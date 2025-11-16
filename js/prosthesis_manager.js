/**
 * prosthesis_manager.js - 假肢对应点管理器
 *
 * 功能：
 * - 管理假肢marker与3D mesh表面点的对应关系
 * - 保存/加载对应点数据
 * - 提供对应点标注API
 */

class ProsthesisManager {
    constructor() {
        // Marker-Mesh对应关系：[{marker_idx, marker_3d(mm), mesh_point_3d(mm), mesh_point_local(mesh单位), mesh_vertex_idx, distance(mm)}]
        this.correspondences = [];

        // 当前选中的假肢marker（等待选择mesh点）
        this.selectedProsthesisMarker = null;

        // 当前帧的marker数据
        this.currentMarkers3D = null;
        this.currentFrameIdx = 0;

        // 引用joint manager来识别哪些markers是假肢markers
        this.jointManager = null;

        // 手动指定的假肢marker集合
        this.manualProsthesisMarkers = new Set();

        console.log('ProsthesisManager: 已初始化');
    }

    /**
     * 设置joint manager引用
     * @param {JointManager} jointManager
     */
    setJointManager(jointManager) {
        this.jointManager = jointManager;
    }

    /**
     * 更新当前帧数据
     * @param {Array} markers3D - 3D marker数组
     * @param {number} frameIdx - 帧索引
     */
    updateFrameData(markers3D, frameIdx) {
        this.currentMarkers3D = markers3D;
        this.currentFrameIdx = frameIdx;
    }

    /**
     * 检查marker是否是假肢marker（未分配给任何joint）
     * @param {number} markerIndex - Marker索引
     * @returns {boolean}
     */
    isProsthesisMarker(markerIndex) {
        if (this.manualProsthesisMarkers.size > 0) {
            return this.manualProsthesisMarkers.has(markerIndex);
        }

        if (!this.jointManager) return true;  // 如果没有joint manager，默认都是假肢marker

        // 检查marker是否已分配给任何joint
        const jointMarkerMap = this.jointManager.jointMarkerMap;
        for (const markerIndices of Object.values(jointMarkerMap)) {
            if (Array.isArray(markerIndices) && markerIndices.includes(markerIndex)) {
                return false;  // 已分配给joint，不是假肢marker
            }
        }

        return true;  // 未分配，是假肢marker
    }

    /**
     * 获取所有假肢markers
     * @returns {Array<number>} 假肢marker索引数组
     */
    getProsthesisMarkers() {
        if (this.manualProsthesisMarkers.size > 0) {
            return Array.from(this.manualProsthesisMarkers).sort((a, b) => a - b);
        }

        if (!this.currentMarkers3D) return [];

        const prosthesisMarkers = [];
        for (let i = 0; i < this.currentMarkers3D.length; i++) {
            if (this.currentMarkers3D[i] !== null && this.isProsthesisMarker(i)) {
                prosthesisMarkers.push(i);
            }
        }
        return prosthesisMarkers;
    }

    /**
     * 手动设置假肢markers
     * @param {number[]} markerIndices
     */
    setProsthesisMarkers(markerIndices) {
        this.manualProsthesisMarkers.clear();
        markerIndices.forEach(idx => {
            if (Number.isInteger(idx) && idx >= 0) {
                this.manualProsthesisMarkers.add(idx);
            }
        });
        this._notifyProsthesisSetUpdate();
    }

    /**
     * 添加假肢markers
     * @param {number[]} markerIndices
     */
    addProsthesisMarkers(markerIndices) {
        let changed = false;
        markerIndices.forEach(idx => {
            if (Number.isInteger(idx) && idx >= 0 && !this.manualProsthesisMarkers.has(idx)) {
                this.manualProsthesisMarkers.add(idx);
                changed = true;
            }
        });
        if (changed) {
            this._notifyProsthesisSetUpdate();
        }
    }

    /**
     * 清空手动假肢marker集合
     */
    clearManualProsthesisMarkers() {
        if (this.manualProsthesisMarkers.size > 0) {
            this.manualProsthesisMarkers.clear();
            this._notifyProsthesisSetUpdate();
        }
    }

    /**
     * 获取当前手动假肢markers
     * @returns {number[]}
     */
    getManualProsthesisMarkers() {
        return Array.from(this.manualProsthesisMarkers).sort((a, b) => a - b);
    }

    /**
     * 选中假肢marker（等待选择mesh点）
     * @param {number} markerIndex - Marker索引
     * @returns {boolean} 是否成功
     */
    selectProsthesisMarker(markerIndex) {
        if (!this.isProsthesisMarker(markerIndex)) {
            console.warn(`ProsthesisManager: Marker ${markerIndex} 不是假肢marker（已分配给joint）`);
            return false;
        }

        if (!this.currentMarkers3D || !this.currentMarkers3D[markerIndex]) {
            console.warn(`ProsthesisManager: Marker ${markerIndex} 在当前帧不存在`);
            return false;
        }

        this.selectedProsthesisMarker = markerIndex;
        console.log(`ProsthesisManager: 选中假肢marker ${markerIndex}，等待选择mesh点`);
        return true;
    }

    /**
     * 取消选中假肢marker
     */
    deselectProsthesisMarker() {
        this.selectedProsthesisMarker = null;
        console.log('ProsthesisManager: 已取消选中假肢marker');
    }

    /**
     * 建立marker-mesh对应关系
     * @param {Array} meshPoint3DLocal - Mesh表面点3D坐标（mesh本地坐标系，mesh单位） [x, y, z]
     * @param {number} meshVertexIdx - Mesh顶点索引
     * @returns {boolean} 是否成功
     */
    addCorrespondence(meshPoint3DLocal, meshVertexIdx) {
        if (this.selectedProsthesisMarker === null) {
            console.warn('ProsthesisManager: 没有选中的假肢marker');
            return false;
        }

        const markerIdx = this.selectedProsthesisMarker;
        const marker3D = this.currentMarkers3D[markerIdx];

        if (!marker3D) {
            console.warn(`ProsthesisManager: Marker ${markerIdx} 不存在`);
            return false;
        }

        // 坐标单位转换：mesh本地单位 -> 毫米(mm)
        const scale = (typeof MESH_TO_MM !== 'undefined') ? MESH_TO_MM : 1000.0;
        const meshPoint3Dmm = [
            meshPoint3DLocal[0] * scale,
            meshPoint3DLocal[1] * scale,
            meshPoint3DLocal[2] * scale
        ];

        // 计算距离（单位：mm）
        const dx = marker3D[0] - meshPoint3Dmm[0];
        const dy = marker3D[1] - meshPoint3Dmm[1];
        const dz = marker3D[2] - meshPoint3Dmm[2];
        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);

        // 检查是否已存在对应关系
        const existingIdx = this.correspondences.findIndex(c => c.marker_idx === markerIdx);
        if (existingIdx !== -1) {
            // 更新已有对应关系
            this.correspondences[existingIdx] = {
                marker_idx: markerIdx,
                marker_3d: [...marker3D], // mm
                mesh_point_3d: [...meshPoint3Dmm], // mm
                mesh_point_local: [...meshPoint3DLocal], // mesh单位
                mesh_vertex_idx: meshVertexIdx,
                distance: distance // mm
            };
            console.log(`ProsthesisManager: 更新了 Marker ${markerIdx} 的对应关系 (distance: ${distance.toFixed(2)}mm)`);
        } else {
            // 添加新对应关系
            this.correspondences.push({
                marker_idx: markerIdx,
                marker_3d: [...marker3D], // mm
                mesh_point_3d: [...meshPoint3Dmm], // mm
                mesh_point_local: [...meshPoint3DLocal], // mesh单位
                mesh_vertex_idx: meshVertexIdx,
                distance: distance // mm
            });
            console.log(`ProsthesisManager: 建立了 Marker ${markerIdx} ↔ Mesh Vertex ${meshVertexIdx} 的对应关系 (distance: ${distance.toFixed(2)}mm)`);
        }

        // 自动取消选中
        this.deselectProsthesisMarker();
        this._notifyCorrespondenceUpdate();

        return true;
    }

    /**
     * 删除对应关系
     * @param {number} markerIdx - Marker索引
     * @returns {boolean} 是否成功
     */
    removeCorrespondence(markerIdx) {
        const idx = this.correspondences.findIndex(c => c.marker_idx === markerIdx);
        if (idx !== -1) {
            this.correspondences.splice(idx, 1);
            console.log(`ProsthesisManager: 删除了 Marker ${markerIdx} 的对应关系`);
            this._notifyCorrespondenceUpdate();
            return true;
        }
        return false;
    }

    /**
     * 删除最后一个对应关系
     * @returns {boolean}
     */
    removeLastCorrespondence() {
        if (this.correspondences.length === 0) {
            console.warn('ProsthesisManager: 没有对应关系可删除');
            return false;
        }
        const removed = this.correspondences.pop();
        if (removed) {
            console.log(`ProsthesisManager: 删除最后一个对应关系 (Marker ${removed.marker_idx})`);
            this._notifyCorrespondenceUpdate();
            return true;
        }
        return false;
    }

    /**
     * 清空所有对应关系
     */
    clearAllCorrespondences() {
        this.correspondences = [];
        this.selectedProsthesisMarker = null;
        this._notifyCorrespondenceUpdate();
        console.log('ProsthesisManager: 已清空所有对应关系');
    }

    /**
     * 获取marker的对应关系
     * @param {number} markerIdx - Marker索引
     * @returns {Object|null} 对应关系对象或null
     */
    getCorrespondence(markerIdx) {
        return this.correspondences.find(c => c.marker_idx === markerIdx) || null;
    }

    /**
     * 导出对应点数据
     * @returns {Object}
     */
    exportCorrespondences() {
        return {
            metadata: {
                version: '1.0',
                created_at: new Date().toISOString(),
                frame_idx: this.currentFrameIdx,
                num_correspondences: this.correspondences.length
            },
            correspondences: this.correspondences
        };
    }

    /**
     * 导入对应点数据
     * @param {Object} data - 对应点数据
     * @returns {boolean} 是否成功
     */
    importCorrespondences(data) {
        try {
            if (!data) {
                console.error('ProsthesisManager: 导入数据为空');
                return false;
            }

            const correspondences = data.correspondences || data;

            if (!Array.isArray(correspondences)) {
                console.error('ProsthesisManager: 无效的对应点数据格式');
                return false;
            }

            const scale = (typeof MESH_TO_MM !== 'undefined') ? MESH_TO_MM : 1000.0;
            this.correspondences = correspondences.map(c => {
                const hasLocal = Array.isArray(c.mesh_point_local) && c.mesh_point_local.length === 3;
                const hasMM = Array.isArray(c.mesh_point_3d) && c.mesh_point_3d.length === 3;
                let meshLocal = hasLocal ? c.mesh_point_local : null;
                let meshMM = hasMM ? c.mesh_point_3d : null;
                // 如果只有一种表示，尝试推导另一种（尽力而为）
                if (!meshLocal && meshMM) {
                    meshLocal = [meshMM[0]/scale, meshMM[1]/scale, meshMM[2]/scale];
                }
                if (!meshMM && meshLocal) {
                    meshMM = [meshLocal[0]*scale, meshLocal[1]*scale, meshLocal[2]*scale];
                }
                return {
                    marker_idx: c.marker_idx,
                    marker_3d: c.marker_3d,
                    mesh_point_3d: meshMM,
                    mesh_point_local: meshLocal,
                    mesh_vertex_idx: c.mesh_vertex_idx,
                    distance: c.distance
                };
            });

            console.log(`ProsthesisManager: 成功导入 ${this.correspondences.length} 个对应点`);
            this._notifyCorrespondenceUpdate();
            return true;

        } catch (error) {
            console.error('ProsthesisManager: 导入对应点数据失败:', error);
            return false;
        }
    }

    /**
     * 保存对应点到文件
     */
    saveToFile() {
        const data = this.exportCorrespondences();
        const jsonString = JSON.stringify(data, null, 2);
        const blob = new Blob([jsonString], { type: 'application/json' });
        const url = URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = url;
        a.download = `prosthesis_correspondences_frame_${this.currentFrameIdx}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        console.log('ProsthesisManager: 对应点数据已保存到文件');
    }

    /**
     * 从文件加载对应点
     */
    loadFromFile() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';

        input.onchange = (event) => {
            const file = event.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = (e) => {
                try {
                    const data = JSON.parse(e.target.result);
                    const success = this.importCorrespondences(data);

                    if (success) {
                        alert(`成功加载对应点数据！\n已导入 ${this.correspondences.length} 个对应点。`);

                        // 通知视图更新
                        // TODO: 更新mesh视图显示对应点
                    } else {
                        alert('加载对应点数据失败，请检查文件格式。');
                    }
                } catch (error) {
                    console.error('ProsthesisManager: 解析JSON文件失败:', error);
                    alert('解析JSON文件失败，请检查文件格式。');
                }
            };

            reader.readAsText(file);
        };

        input.click();
    }
}

// 全局实例（单例模式）
let _prosthesisManagerInstance = null;

/**
 * 获取ProsthesisManager单例
 */
function getProsthesisManager() {
    if (_prosthesisManagerInstance === null) {
        _prosthesisManagerInstance = new ProsthesisManager();
    }
    return _prosthesisManagerInstance;
}

/**
 * 对应点更新时通知视图/UI
 */
ProsthesisManager.prototype._notifyCorrespondenceUpdate = function() {
    if (typeof window !== 'undefined') {
        if (window.getViewMesh) {
            const viewMesh = window.getViewMesh();
            if (viewMesh && typeof viewMesh.refreshCorrespondenceMarkers === 'function') {
                viewMesh.refreshCorrespondenceMarkers(this.correspondences);
            }
        }
        if (window.getRegistrationPanel) {
            const registrationPanel = window.getRegistrationPanel();
            if (registrationPanel && typeof registrationPanel.refresh === 'function') {
                registrationPanel.refresh();
            }
        }
        if (window.__annotationApp && typeof window.__annotationApp.refreshProsthesisMarkersUI === 'function') {
            window.__annotationApp.refreshProsthesisMarkersUI();
        }
    }

    const corrCount = document.getElementById('corr-count');
    if (corrCount) {
        corrCount.textContent = this.correspondences.length;
    }
};
ProsthesisManager.prototype._notifyProsthesisSetUpdate = function() {
    if (typeof window !== 'undefined') {
        if (window.__annotationApp && typeof window.__annotationApp.refreshProsthesisMarkersUI === 'function') {
            window.__annotationApp.refreshProsthesisMarkersUI();
        }
    }
};
