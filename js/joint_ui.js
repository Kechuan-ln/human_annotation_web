/**
 * joint_ui.js - Joint列表UI生成和交互
 *
 * 功能：
 * - 动态生成joint列表HTML
 * - 处理joint选择和分配交互
 * - 更新UI状态显示
 */

class JointUI {
    constructor(containerId = 'joint-list') {
        this.containerId = containerId;
        this.container = null;
        this.jointManager = null;

        console.log('JointUI: 已初始化');
    }

    /**
     * 初始化UI
     * @param {JointManager} jointManager - Joint管理器实例
     */
    initialize(jointManager) {
        this.jointManager = jointManager;
        this.container = document.getElementById(this.containerId);

        if (!this.container) {
            console.error(`JointUI: 未找到容器 #${this.containerId}`);
            return false;
        }

        // 生成joint列表
        this.renderJointList();

        console.log('JointUI: 初始化完成');
        return true;
    }

    /**
     * 渲染joint列表
     */
    renderJointList() {
        if (!this.container) return;

        // 清空容器
        this.container.innerHTML = '';

        // 为每个joint创建一个列表项
        H36M_JOINTS.forEach(joint => {
            const item = this.createJointItem(joint);
            this.container.appendChild(item);
        });
    }

    /**
     * 创建单个joint列表项
     * @param {Object} joint - Joint定义
     * @returns {HTMLElement} Joint列表项元素
     */
    createJointItem(joint) {
        const item = document.createElement('div');
        item.className = 'joint-item';
        item.dataset.jointId = joint.id;

        // Joint颜色指示器
        const colorIndicator = document.createElement('div');
        colorIndicator.className = 'joint-color';
        colorIndicator.style.backgroundColor = joint.color;

        // Joint名称
        const nameSpan = document.createElement('span');
        nameSpan.className = 'joint-name';
        nameSpan.textContent = `${joint.display}`;

        // Marker分配状态
        const markerSpan = document.createElement('span');
        markerSpan.className = 'joint-marker';
        markerSpan.textContent = '-';
        markerSpan.dataset.jointId = joint.id;

        // 分配按钮
        const assignBtn = document.createElement('button');
        assignBtn.className = 'btn btn-xs btn-assign';
        assignBtn.textContent = '分配';
        assignBtn.dataset.jointId = joint.id;
        assignBtn.onclick = () => this.onAssignButtonClick(joint.id);

        // 取消按钮
        const unassignBtn = document.createElement('button');
        unassignBtn.className = 'btn btn-xs btn-unassign';
        unassignBtn.textContent = '×';
        unassignBtn.style.display = 'none';
        unassignBtn.dataset.jointId = joint.id;
        unassignBtn.onclick = () => this.onUnassignButtonClick(joint.id);

        // 组装
        item.appendChild(colorIndicator);
        item.appendChild(nameSpan);
        item.appendChild(markerSpan);
        item.appendChild(assignBtn);
        item.appendChild(unassignBtn);

        return item;
    }

    /**
     * 分配按钮点击事件
     * @param {number} jointId - Joint ID
     */
    onAssignButtonClick(jointId) {
        if (!this.jointManager) return;

        // 获取选中的markers
        let selectedMarkers = Array.from(this.jointManager.selectedMarkers);

        if (selectedMarkers.length === 0) {
            console.warn(`JointUI: 没有选中的marker可分配给 Joint ${jointId}`);
            alert('请先在3D或2D视图中选择markers');
            return;
        }

        // 获取joint配置
        const jointConfig = JOINT_CONFIG.find(j => j.id === jointId);
        if (!jointConfig) {
            console.error(`JointUI: 找不到 Joint ${jointId} 的配置`);
            return;
        }

        const jointName = jointConfig.display || jointConfig.name || `Joint ${jointId}`;
        // 放宽：添加到“全局候选集合”，数量不限，由运行时按帧动态选取所需数量
        const confirmMessage = selectedMarkers.length === 1 ?
            `是否将 Marker ${selectedMarkers[0]} 添加到 "${jointName}" 的候选集合?` :
            `是否将 ${selectedMarkers.length} 个markers (${selectedMarkers.join(', ')}) 添加到 "${jointName}" 的候选集合?`;

        const confirmed = window.confirm(confirmMessage);
        if (!confirmed) {
            return;
        }

        // 添加到全局候选集合
        const success = this.jointManager.addMarkersToJointGlobal(jointId, selectedMarkers);

        if (success) {
            console.log(`JointUI: 成功将 ${selectedMarkers.length} 个markers [${selectedMarkers.join(', ')}] 分配给 Joint ${jointId}`);

            // 清空marker选择
            this.jointManager.clearSelection();

            // 更新UI显示（展示全局候选集合）
            this.updateJointDisplay(jointId);

            // 通知3D视图更新
            if (window.getView3D) {
                const view3D = window.getView3D();
                if (view3D && view3D._updateMarkerHighlights) {
                    view3D._updateMarkerHighlights();
                }
            }

            // 通知2D视图更新
            if (window.getView2D) {
                const view2D = window.getView2D();
                if (view2D && view2D.render) {
                    view2D.render();
                }
            }
        } else {
            const rep = (typeof this.jointManager.getLastAddGlobalReport === 'function') ? this.jointManager.getLastAddGlobalReport() : null;
            let msg = '分配失败：没有任何新marker被加入候选集合。';
            if (rep) {
                const parts = [];
                if (rep.skipped_used_by_other && rep.skipped_used_by_other.length) parts.push(`被其他关节占用: ${rep.skipped_used_by_other.join(',')}`);
                if (rep.skipped_invalid && rep.skipped_invalid.length) parts.push(`无效索引: ${rep.skipped_invalid.join(',')}`);
                if (rep.skipped_out_of_range && rep.skipped_out_of_range.length) parts.push(`超出范围: ${rep.skipped_out_of_range.join(',')}`);
                if (parts.length) msg += `\n原因：${parts.join('；')}`;
            }
            console.error(`JointUI: 分配失败 - Markers [${selectedMarkers.join(', ')}] 到 Joint ${jointId}`);
            alert(msg);
        }
    }

    /**
     * 取消分配按钮点击事件
     * @param {number} jointId - Joint ID
     */
    onUnassignButtonClick(jointId) {
        if (!this.jointManager) return;

        const success = this.jointManager.unassignJoint(jointId);

        if (success) {
            console.log(`JointUI: 取消了 Joint ${jointId} 的marker分配`);

            // 更新UI显示
            this.updateJointDisplay(jointId);

            // 通知3D视图更新
            if (window.getView3D) {
                const view3D = window.getView3D();
                if (view3D && view3D._updateMarkerHighlights) {
                    view3D._updateMarkerHighlights();
                }
            }

            // 通知2D视图更新
            if (window.getView2D) {
                const view2D = window.getView2D();
                if (view2D && view2D.render) {
                    view2D.render();
                }
            }
        }
    }

    /**
     * 高亮显示选中的joint
     * @param {number} jointId - Joint ID
     */
    highlightSelectedJoint(jointId) {
        // 移除所有高亮
        const allItems = this.container.querySelectorAll('.joint-item');
        allItems.forEach(item => item.classList.remove('selected'));

        // 添加高亮到当前joint
        const item = this.container.querySelector(`.joint-item[data-joint-id="${jointId}"]`);
        if (item) {
            item.classList.add('selected');
        }
    }

    /**
     * 清除joint高亮
     */
    clearJointHighlight() {
        const allItems = this.container.querySelectorAll('.joint-item');
        allItems.forEach(item => item.classList.remove('selected'));
    }

    /**
     * 更新单个joint的显示
     * @param {number} jointId - Joint ID
     */
    updateJointDisplay(jointId) {
        if (!this.jointManager) return;

        // 显示全局候选集合更直观（当前帧的生效集合可能小于候选数）
        const markerIndices = this.jointManager.getJointMarkersGlobal(jointId);
        const markerSpan = this.container.querySelector(`.joint-marker[data-joint-id="${jointId}"]`);
        const assignBtn = this.container.querySelector(`.btn-assign[data-joint-id="${jointId}"]`);
        const unassignBtn = this.container.querySelector(`.btn-unassign[data-joint-id="${jointId}"]`);

        if (markerSpan) {
            if (markerIndices !== null && markerIndices.length > 0) {
                // 显示所有分配的markers
                const markerText = markerIndices.map(idx => `M${idx}`).join(',');
                markerSpan.textContent = markerText;
                markerSpan.classList.add('assigned');

                // 添加tooltip显示完整信息
                markerSpan.title = `已分配 ${markerIndices.length} 个markers: ${markerIndices.join(', ')}`;
            } else {
                markerSpan.textContent = '-';
                markerSpan.classList.remove('assigned');
                markerSpan.title = '';
            }
        }

        if (assignBtn && unassignBtn) {
            // 始终显示“分配”按钮，允许随时追加候选点
            assignBtn.style.display = 'inline-block';
            // 仅当已有候选点时显示“×”（清空该joint候选）
            unassignBtn.style.display = (markerIndices !== null && markerIndices.length > 0)
                ? 'inline-block'
                : 'none';
        }
    }

    /**
     * 更新所有joints的显示
     */
    updateAllJointsDisplay() {
        H36M_JOINTS.forEach(joint => {
            this.updateJointDisplay(joint.id);
        });
    }

    /**
     * 显示分配成功消息
     * @param {number} jointId - Joint ID
     * @param {number} markerIndex - Marker索引
     */
    showAssignmentSuccess(jointId, markerIndex) {
        const jointName = getJointDisplayName(jointId);
        console.log(`✓ ${jointName} ← Marker ${markerIndex}`);

        // 更新显示
        this.updateJointDisplay(jointId);

        // 清除高亮
        this.clearJointHighlight();
    }

    /**
     * 显示分配失败消息
     * @param {string} message - 错误消息
     */
    showAssignmentError(message) {
        console.error(`✗ 分配失败: ${message}`);
        alert(`分配失败: ${message}`);
    }
}

// 全局实例（单例模式）
let _jointUIInstance = null;

/**
 * 获取JointUI单例
 */
function getJointUI() {
    if (_jointUIInstance === null) {
        _jointUIInstance = new JointUI();
    }
    return _jointUIInstance;
}

/**
 * 初始化JointUI
 * @param {JointManager} jointManager - Joint管理器实例
 */
function initializeJointUI(jointManager) {
    const jointUI = getJointUI();
    return jointUI.initialize(jointManager);
}
