/**
 * 主应用控制器
 *
 * 功能：
 * - 初始化应用
 * - 管理全局状态
 * - 协调各个模块
 */

class App {
    constructor() {
        // 数据加载器
        this.dataLoader = null;

        // 视图实例
        this.view3D = null;
        this.view2D = null;
        this.viewMesh = null;

        // Joint标注管理器
        this.jointManager = null;
        this.jointUI = null;
        this.prosthesisManager = null;
        this.registrationPanel = null;

        // 当前模式（'joint' 或 'prosthesis'）
        this.currentMode = UI_CONFIG && UI_CONFIG.MODES
            ? UI_CONFIG.MODES.JOINT_ANNOTATION
            : 'JOINT_ANNOTATION';

        // 是否已初始化
        this.initialized = false;

        // 假肢相关状态
        this.frameTransforms = new Map(); // frame_idx -> {rotation, translation}
        this.currentFrameIdx = 0;
        this.lastPnPResult = null;
        this.lastICPResult = null;
        this.latestGlobalResult = null;

        if (typeof window !== 'undefined') {
            window.__annotationApp = this;
        }
    }

    /**
     * 初始化应用
     */
    async initialize() {
        console.log('App: 开始初始化...');

        try {
            // 1. 初始化数据加载器
            console.log('App: 初始化数据加载器...');
            const success = await initializeDataLoader();

            if (!success) {
                throw new Error('数据加载器初始化失败');
            }

            this.dataLoader = getDataLoader();

            // 应用默认帧范围（若有配置）
            if (UI_CONFIG && Array.isArray(UI_CONFIG.DEFAULT_FRAME_RANGE)) {
                const [defaultStart, defaultEnd] = UI_CONFIG.DEFAULT_FRAME_RANGE;
                try {
                    this.dataLoader.setFrameRange(defaultStart, defaultEnd);
                } catch (err) {
                    console.warn('无法应用默认帧范围:', err);
                }
            }

            // 2. 初始化3D视图
            console.log('App: 初始化3D视图...');
            const view3DSuccess = initializeView3D();
            if (view3DSuccess) {
                this.view3D = getView3D();
                console.log('✓ 3D视图初始化成功');
            } else {
                console.warn('⚠ 3D视图初始化失败');
            }

            // 3. 初始化2D视图
            console.log('App: 初始化2D视图...');
            const view2DSuccess = initializeView2D();
            if (view2DSuccess) {
                this.view2D = getView2D();
                console.log('✓ 2D视图初始化成功');
            } else {
                console.warn('⚠ 2D视图初始化失败');
            }

            // 4. 初始化Joint标注管理器
            console.log('App: 初始化Joint标注管理器...');
            this.jointManager = getJointManager();
            console.log('✓ Joint标注管理器初始化成功');

            // 5. 初始化Joint标注UI
            console.log('App: 初始化Joint标注UI...');
            const jointUISuccess = initializeJointUI(this.jointManager);
            if (jointUISuccess) {
                this.jointUI = getJointUI();
                console.log('✓ Joint标注UI初始化成功');
            } else {
                console.warn('⚠ Joint标注UI初始化失败');
            }

            // 6. 初始化假肢管理器
            console.log('App: 初始化假肢管理器...');
            this.prosthesisManager = getProsthesisManager();
            if (this.prosthesisManager && this.jointManager) {
                this.prosthesisManager.setJointManager(this.jointManager);
            }

            // 7. 初始化Mesh视图
            console.log('App: 初始化Mesh视图...');
            const viewMeshSuccess = initializeViewMesh();
            if (viewMeshSuccess) {
                this.viewMesh = getViewMesh();
                if (this.viewMesh) {
                    this.viewMesh.setProsthesisManager(this.prosthesisManager);
                    this.viewMesh.setJointManager(this.jointManager);
                    const showMeshCheckbox = document.getElementById('chk-show-mesh');
                    const meshVisible = showMeshCheckbox ? showMeshCheckbox.checked : false;
                    this.viewMesh.setVisible(meshVisible);
                }
                console.log('✓ Mesh视图初始化成功');
            } else {
                console.warn('⚠ Mesh视图初始化失败');
            }

            // 8. 初始化配准面板
            console.log('App: 初始化配准面板...');
            const registrationPanelSuccess = initializeRegistrationPanel(this.prosthesisManager);
            if (registrationPanelSuccess) {
                this.registrationPanel = getRegistrationPanel();
                if (this.registrationPanel && this.prosthesisManager) {
                    this.registrationPanel.setProsthesisManager(this.prosthesisManager);
                }
                console.log('✓ 配准面板初始化成功');
            } else {
                console.warn('⚠ 配准面板初始化失败');
            }

            this.refreshProsthesisMarkersUI();

            // 9. 连接Joint Manager到视图
            if (this.view3D && this.jointManager) {
                this.view3D.setJointManager(this.jointManager);
                if (this.prosthesisManager && this.view3D.setProsthesisManager) {
                    this.view3D.setProsthesisManager(this.prosthesisManager);
                }
                console.log('✓ 3D视图已连接Joint Manager');
            }
            if (this.view2D && this.jointManager) {
                this.view2D.setJointManager(this.jointManager);
                console.log('✓ 2D视图已连接Joint Manager');
            }

            // 10. 设置事件监听器
            this.setupEventListeners();

            // 11. 更新UI显示数据集信息
            this.updateDatasetInfo();

            // 12. 加载初始帧（Frame 0）
            await this.onFrameChange(0);

            this.initialized = true;
            console.log('✓ App: 初始化完成');

            return true;

        } catch (error) {
            console.error('App: 初始化失败', error);
            showError(`应用初始化失败: ${error.message}`);
            return false;
        }
    }

    /**
     * 设置事件监听器
     */
    setupEventListeners() {
        // 帧控制
        const frameSlider = document.getElementById('frame-slider');
        const prevFrameBtn = document.getElementById('btn-prev-frame');
        const nextFrameBtn = document.getElementById('btn-next-frame');
        const playBtn = document.getElementById('btn-play');

        if (frameSlider) {
            frameSlider.addEventListener('input', (e) => {
                this.onFrameChange(parseInt(e.target.value, 10));
            });
        }

        if (prevFrameBtn) {
            prevFrameBtn.addEventListener('click', () => {
                this.previousFrame();
            });
        }

        if (nextFrameBtn) {
            nextFrameBtn.addEventListener('click', () => {
                this.nextFrame();
            });
        }

        if (playBtn) {
            playBtn.addEventListener('click', () => {
                this.togglePlay();
            });
        }

        // 模式切换
        const modeButtons = document.querySelectorAll('input[name="mode"]');
        modeButtons.forEach(btn => {
            btn.addEventListener('change', (e) => {
                if (e.target.checked) {
                    this.switchMode(e.target.value);
                }
            });
        });

        // 选择工具切换
        const toolClickBtn = document.getElementById('btn-tool-click');
        const toolRectangleBtn = document.getElementById('btn-tool-rectangle');
        const clearSelectionBtn = document.getElementById('btn-clear-selection');

        if (toolClickBtn) {
            toolClickBtn.addEventListener('click', () => {
                this.switchSelectionTool('click');
            });
        }

        if (toolRectangleBtn) {
            toolRectangleBtn.addEventListener('click', () => {
                this.switchSelectionTool('rectangle');
            });
        }

        if (clearSelectionBtn) {
            clearSelectionBtn.addEventListener('click', () => {
                this.clearSelection();
            });
        }

        // 显示选项
        const showMeshCheckbox = document.getElementById('chk-show-mesh');
        if (showMeshCheckbox) {
            showMeshCheckbox.addEventListener('change', (event) => {
                if (this.viewMesh) {
                    this.viewMesh.setVisible(event.target.checked);
                }
            });
        }

        // 显示人体Markers
        const showHumanMarkersCheckbox = document.getElementById('chk-show-human-markers');
        if (showHumanMarkersCheckbox) {
            showHumanMarkersCheckbox.addEventListener('change', (event) => {
                const show = !!event.target.checked;
                if (this.view3D && this.view3D.setShowHumanMarkers) {
                    this.view3D.setShowHumanMarkers(show);
                }
                if (this.view2D && this.view2D.setShowMarkers) {
                    this.view2D.setShowMarkers(show);
                }
            });
        }

        // 显示Skeleton
        const showSkeletonCheckbox = document.getElementById('chk-show-skeleton');
        if (showSkeletonCheckbox) {
            showSkeletonCheckbox.addEventListener('change', (event) => {
                const show = !!event.target.checked;
                if (this.view3D && this.view3D.setShowSkeleton) {
                    this.view3D.setShowSkeleton(show);
                }
                if (this.view2D && this.view2D.setShowSkeleton) {
                    this.view2D.setShowSkeleton(show);
                }
            });
        }

        const addProsthesisBtn = document.getElementById('btn-add-prosthesis-markers');
        if (addProsthesisBtn) {
            addProsthesisBtn.addEventListener('click', () => this.addSelectedMarkersToProsthesisSet());
        }

        const clearProsthesisBtn = document.getElementById('btn-clear-prosthesis-markers');
        if (clearProsthesisBtn) {
            clearProsthesisBtn.addEventListener('click', () => this.clearProsthesisMarkerSet());
        }

        // 帧范围输入
        const applyFrameRangeBtn = document.getElementById('btn-apply-frame-range');
        if (applyFrameRangeBtn) {
            applyFrameRangeBtn.addEventListener('click', () => {
                this.applyFrameRangeFromInputs();
            });
        }

        const frameStartInput = document.getElementById('input-frame-start');
        const frameEndInput = document.getElementById('input-frame-end');
        if (frameStartInput && frameEndInput) {
            const handleEnter = (event) => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    this.applyFrameRangeFromInputs();
                }
            };
            frameStartInput.addEventListener('keydown', handleEnter);
            frameEndInput.addEventListener('keydown', handleEnter);
        }

        // 加载/保存/导出按钮
        const loadBtn = document.getElementById('btn-load');
        const saveBtn = document.getElementById('btn-save');
        const exportBtn = document.getElementById('btn-export');

        if (loadBtn) {
            loadBtn.addEventListener('click', () => {
                this.loadAnnotation();
            });
        }

        if (saveBtn) {
            saveBtn.addEventListener('click', () => {
                this.saveAnnotation();
            });
        }

        if (exportBtn) {
            exportBtn.addEventListener('click', () => {
                this.exportAnnotation();
            });
        }

        // 3D视图控制
        const resetCamera3DBtn = document.getElementById('btn-reset-camera-3d');
        if (resetCamera3DBtn) {
            resetCamera3DBtn.addEventListener('click', () => {
                if (this.view3D) {
                    this.view3D.resetCamera();
                }
            });
        }

        console.log('✓ 事件监听器已设置');
    }

    /**
     * 更新数据集信息显示
     */
    updateDatasetInfo() {
        if (!this.dataLoader || !this.dataLoader.isInitialized()) {
            return;
        }

        const info = this.dataLoader.getInfo();
        const range = this.dataLoader.getFrameRange();
        const visibleCount = Math.max(this.dataLoader.getVisibleFrameCount(), 1);

        // 更新帧滑块范围
        const frameSlider = document.getElementById('frame-slider');
        if (frameSlider) {
            frameSlider.max = visibleCount - 1;
            frameSlider.value = 0;
        }

        const currentFrameEl = document.getElementById('current-frame-display');
        if (currentFrameEl) {
            currentFrameEl.textContent = range.start;
        }

        // 更新总帧数显示
        const totalFramesEl = document.getElementById('total-frames-display');
        if (totalFramesEl) {
            totalFramesEl.textContent = range.end;
        }

        const frameStartInput = document.getElementById('input-frame-start');
        if (frameStartInput) {
            frameStartInput.value = range.start;
            frameStartInput.min = 0;
            frameStartInput.max = info.num_frames - 1;
        }

        const frameEndInput = document.getElementById('input-frame-end');
        if (frameEndInput) {
            frameEndInput.value = range.end;
            frameEndInput.min = 0;
            frameEndInput.max = info.num_frames - 1;
        }

        if (this.view2D && this.view2D.setCameraParameters && info) {
            this.view2D.setCameraParameters(info.K, info.dist, info.rvec, info.tvec);
        }

        console.log(`✓ 数据集信息已更新: ${info.num_markers} markers, ${info.num_frames} frames`);
    }

    /**
     * 帧切换
     */
    async onFrameChange(frameIdx) {
        if (!this.dataLoader) return;

        try {
            const frameRange = this.dataLoader.getFrameRange();
            const visibleCount = Math.max(this.dataLoader.getVisibleFrameCount(), 1);
            const clampedRelativeIdx = Math.max(0, Math.min(frameIdx, visibleCount - 1));
            const actualFrameIdx = frameRange.start + clampedRelativeIdx;

            // 更新UI显示的帧号
            const currentFrameEl = document.getElementById('current-frame-display');
            if (currentFrameEl) {
                currentFrameEl.textContent = actualFrameIdx;
            }

            const frameSlider = document.getElementById('frame-slider');
            if (frameSlider && parseInt(frameSlider.value, 10) !== clampedRelativeIdx) {
                frameSlider.value = clampedRelativeIdx;
            }

            // 加载帧数据
            const frameData = await this.dataLoader.loadFrame(actualFrameIdx);

            // 更新3D视图
            if (this.view3D && frameData && frameData.markers_3d) {
                this.view3D.updateMarkers(frameData.markers_3d, actualFrameIdx);
            }

            // 更新2D视图
            if (this.view2D && frameData && frameData.markers_2d) {
                this.view2D.updateMarkers(frameData.markers_2d, actualFrameIdx);
            }

            // 更新Joint标注管理器
            if (frameData && frameData.markers_3d) {
                if (this.jointManager) {
                    this.jointManager.updateFrameData(
                        frameData.markers_3d,
                        actualFrameIdx,
                        frameData.markers_2d || null
                    );
                }

                if (this.prosthesisManager) {
                    this.prosthesisManager.updateFrameData(frameData.markers_3d, actualFrameIdx);
                    // [新增] 检查并报告对应点有效性（但不删除）
                    this._checkProsthesisCorrespondenceValidity(frameData.markers_3d, actualFrameIdx);
                }
            }

            this.currentFrameIdx = actualFrameIdx;
            await this._applyFrameTransform(actualFrameIdx);

            console.log(`Frame changed to ${actualFrameIdx}`);

        } catch (error) {
            console.error(`切换到帧 ${frameIdx} 失败:`, error);
            showError(`加载帧失败: ${error.message}`);
        }
    }

    /**
     * 上一帧
     */
    async previousFrame() {
        if (!this.dataLoader) return;

        const range = this.dataLoader.getFrameRange();
        const visibleIdx = this.dataLoader.currentFrameIdx - range.start;
        if (visibleIdx > 0) {
            await this.onFrameChange(visibleIdx - 1);
        }
    }

    /**
     * 下一帧
     */
    async nextFrame() {
        if (!this.dataLoader) return;

        const range = this.dataLoader.getFrameRange();
        const visibleCount = this.dataLoader.getVisibleFrameCount();
        const visibleIdx = this.dataLoader.currentFrameIdx - range.start;

        if (visibleIdx < visibleCount - 1) {
            await this.onFrameChange(visibleIdx + 1);
        }
    }

    /**
     * 播放/暂停
     */
    togglePlay() {
        console.log('Toggle play - TODO: implement');
        // TODO: 实现播放功能
    }

    /**
     * 切换模式
     */
    switchMode(mode) {
        console.log(`切换到模式: ${mode}`);
        this.currentMode = mode;

        if (mode === UI_CONFIG.MODES.PROSTHESIS_REGISTRATION && this.viewMesh) {
            const showMeshCheckbox = document.getElementById('chk-show-mesh');
            if (showMeshCheckbox && !showMeshCheckbox.checked) {
                showMeshCheckbox.checked = true;
            }
            this.viewMesh.setVisible(true);
        } else if (mode === UI_CONFIG.MODES.JOINT_ANNOTATION && this.prosthesisManager) {
            this.prosthesisManager.deselectProsthesisMarker();
        }
    }

    getCurrentFrameIdx() {
        return this.currentFrameIdx;
    }

    getProsthesisMarkerIndices() {
        if (this.prosthesisManager) {
            const manual = this.prosthesisManager.getManualProsthesisMarkers();
            if (manual && manual.length > 0) {
                return manual;
            }
        }
        if (this.jointManager && this.jointManager.getProsthesisMarkerIndices) {
            return this.jointManager.getProsthesisMarkerIndices();
        }
        return [];
    }

    async handlePnPResult(result) {
        if (!result) return;
        this.lastPnPResult = result;
        const frameIdx = Number.isFinite(result.frame_idx) ? result.frame_idx : this.currentFrameIdx;
        this._storeFrameTransform(frameIdx, result);
        if (frameIdx === this.currentFrameIdx) {
            await this._applyProsthesisVisualization(result);
        }
    }

    async handleICPResult(result) {
        if (!result) return;
        this.lastICPResult = result;
        const frameIdx = Number.isFinite(result.frame_idx) ? result.frame_idx : this.currentFrameIdx;
        this._storeFrameTransform(frameIdx, result);
        if (frameIdx === this.currentFrameIdx) {
            await this._applyProsthesisVisualization(result);
        }
    }

    handleGlobalResult(result) {
        console.log('GlobalResult summary', {
            total: result && Array.isArray(result.transforms) ? result.transforms.length : 0,
            sample: result && Array.isArray(result.transforms)
                ? result.transforms.slice(0, Math.min(5, result.transforms.length))
                : []
        });
        this.latestGlobalResult = result;
        if (this.registrationPanel) {
            this.registrationPanel.latestGlobalResult = result;
        }
        if (!result || !Array.isArray(result.transforms)) return;
        result.transforms.forEach(t => {
            if (t && Number.isFinite(t.frame_idx)) {
                this._storeFrameTransform(t.frame_idx, t, true);
            }
        });
        this._applyFrameTransform(this.currentFrameIdx);
    }

    async _applyProsthesisVisualization(transformResult) {
        if (!transformResult || !transformResult.rotation || !transformResult.translation) {
            console.warn('App: 位姿数据无效，清空假肢可视化');
            await this._clearProsthesisVisualization();
            return;
        }

        // 诊断：对比 PnP 的 R/T 与后端外参
        if (this.view2D && this.view2D.backendRvec && this.view2D.backendTvec) {
            console.log('App: PnP变换诊断:', {
                pnpRotation: transformResult.rotation,
                pnpTranslation: transformResult.translation,
                backendRvec: this.view2D.backendRvec,
                backendTvec: this.view2D.backendTvec,
                pnpTranslationMagnitude: Math.sqrt(
                    transformResult.translation[0]**2 +
                    transformResult.translation[1]**2 +
                    transformResult.translation[2]**2
                ),
                backendTranslationMagnitude: (() => {
                    const t = this.view2D.backendTvec;
                    if (Array.isArray(t) && t.length >= 3) {
                        return Math.sqrt(t[0]**2 + t[1]**2 + t[2]**2);
                    }
                    return 'N/A';
                })()
            });
        }

        if (this.view3D && this.view3D.showProsthesisTransform) {
            await this.view3D.showProsthesisTransform(transformResult);
        }

        // 更新2D视图：传递三角形而不是点，以便绘制平滑的网格表面
        if (this.view2D && this.view2D.updateProsthesisOverlay && this.view3D && this.view3D.getSampledProsthesisTriangles) {
            const triangleData = this.view3D.getSampledProsthesisTriangles(2000);
            console.log('App: 获取假肢三角形数据:', {
                hasData: !!triangleData,
                hasPositions: triangleData && !!triangleData.positions,
                hasTriangles: triangleData && !!triangleData.triangles,
                triangleCount: triangleData ? (triangleData.triangles.length / 3) : 0,
                vertexCount: triangleData ? (triangleData.positions.length / 3) : 0
            });

            if (triangleData && triangleData.positions && triangleData.triangles) {
                // 应用PnP变换（仅一步）
                const transformedPositions = this._applyTransformToPoints(
                    triangleData.positions,
                    transformResult.rotation,
                    transformResult.translation
                );

                // 诊断：检查原始顶点和变换后顶点的范围
                const minMax = { rawMin: [Infinity, Infinity, Infinity], rawMax: [-Infinity, -Infinity, -Infinity],
                                transformedMin: [Infinity, Infinity, Infinity], transformedMax: [-Infinity, -Infinity, -Infinity] };
                for (let i = 0; i < Math.min(100, triangleData.positions.length); i += 3) {
                    for (let j = 0; j < 3; j++) {
                        minMax.rawMin[j] = Math.min(minMax.rawMin[j], triangleData.positions[i + j]);
                        minMax.rawMax[j] = Math.max(minMax.rawMax[j], triangleData.positions[i + j]);
                        minMax.transformedMin[j] = Math.min(minMax.transformedMin[j], transformedPositions[i + j]);
                        minMax.transformedMax[j] = Math.max(minMax.transformedMax[j], transformedPositions[i + j]);
                    }
                }
                console.log('App: 顶点范围诊断 (PnP单变换):', {
                    rawMin: minMax.rawMin,
                    rawMax: minMax.rawMax,
                    transformedMin: minMax.transformedMin,
                    transformedMax: minMax.transformedMax
                });
                console.log('App: 应用PnP变换完成，更新2D视图');
                // 传递变换后的顶点和三角形索引到2D视图
                this.view2D.updateProsthesisOverlay({
                    positions: transformedPositions,
                    triangles: triangleData.triangles
                });
            } else {
                console.warn('App: 获取三角形数据失败，清空假肢可视化');
                if (this.view2D.clearProsthesisOverlay) {
                    this.view2D.clearProsthesisOverlay();
                }
            }
        } else {
            console.warn('App: 缺少必要的方法或对象:', {
                hasView2D: !!this.view2D,
                hasUpdateMethod: this.view2D && !!this.view2D.updateProsthesisOverlay,
                hasView3D: !!this.view3D,
                hasGetTrianglesMethod: this.view3D && !!this.view3D.getSampledProsthesisTriangles
            });
        }
    }

    async _clearProsthesisVisualization() {
        if (this.view3D && this.view3D.hideProsthesisMesh) {
            this.view3D.hideProsthesisMesh();
        }
        if (this.view2D && this.view2D.clearProsthesisOverlay) {
            this.view2D.clearProsthesisOverlay();
        }
    }

    _storeFrameTransform(frameIdx, transform, silent = false) {
        if (!Number.isFinite(frameIdx) || !transform || !transform.rotation || !transform.translation) return;
        const normalized = {
            rotation: this._cloneMatrix(transform.rotation),
            translation: null
        };

        const translation = transform.translation;
        if (Array.isArray(translation)) {
            normalized.translation = translation.slice();
        } else if (translation && typeof translation.length === 'number') {
            normalized.translation = Array.from(translation);
        } else if (Array.isArray(transform.translation)) {
            normalized.translation = transform.translation.slice();
        }

        if (!normalized.rotation || !normalized.translation) return;
        this.frameTransforms.set(frameIdx, normalized);
        if (!silent && frameIdx === this.currentFrameIdx) {
            this._applyProsthesisVisualization(normalized);
        }
    }

    _cloneMatrix(matrix) {
        if (!matrix) return null;
        if (Array.isArray(matrix[0])) {
            return matrix.map(row => row.slice());
        }
        // flat array assumed length 9
        if (Array.isArray(matrix) && matrix.length === 9) {
            return [
                [matrix[0], matrix[1], matrix[2]],
                [matrix[3], matrix[4], matrix[5]],
                [matrix[6], matrix[7], matrix[8]]
            ];
        }
        return null;
    }

    /**
     * 检查假肢对应点在当前frame的有效性
     * 统计无效对应点但不删除（临时过滤方案）
     */
    _checkProsthesisCorrespondenceValidity(markers3D, frameIdx) {
        if (!this.prosthesisManager) return;

        const allCorrespondences = this.prosthesisManager.correspondences || [];
        if (allCorrespondences.length === 0) return;

        // 统计有效/无效对应点（但不修改原始状态）
        let validCount = 0;
        let invalidCount = 0;
        const invalidMarkers = [];

        for (const corr of allCorrespondences) {
            const markerIdx = corr.marker_idx !== undefined ? corr.marker_idx : corr.marker_index;
            const marker3d = markers3D[markerIdx];

            if (marker3d !== null && marker3d !== undefined) {
                validCount++;
            } else {
                invalidCount++;
                invalidMarkers.push(markerIdx);
            }
        }

        // 保存临时状态用于UI和PnP计算（不修改原始对应点）
        this.currentFrameCorrespondenceStatus = {
            frameIdx: frameIdx,
            validCount: validCount,
            invalidCount: invalidCount,
            totalCount: allCorrespondences.length,
            invalidMarkers: invalidMarkers
        };

        // 只在有对应点被遮挡时显示警告
        if (invalidCount > 0) {
            console.warn(
                `⚠️ Frame ${frameIdx}: ${invalidCount}/${allCorrespondences.length} 个对应点被遮挡\n` +
                `Markers: [${invalidMarkers.join(', ')}]\n` +
                `有效对应点: ${validCount}/${allCorrespondences.length}`
            );
        }
    }

    async _applyFrameTransform(frameIdx) {
        const transform = this.frameTransforms.get(frameIdx);
        console.log('Frame switch', frameIdx, 'hasTransform', !!transform);
        if (transform) {
            await this._applyProsthesisVisualization(transform);
        } else {
            await this._clearProsthesisVisualization();
        }
    }

    /**
     * 两步变换：mesh_local → world → camera
     * 这与后端markers的投影路径一致
     */
    _applyPnPAndBackendTransforms(pointsArray, pnpRotation, pnpTranslation) {
        if (!pointsArray || !pnpRotation || !pnpTranslation) return null;

        // 第一步：PnP变换 (mesh_local → world)
        const pnpRotMatrix = [
            pnpRotation[0][0], pnpRotation[0][1], pnpRotation[0][2],
            pnpRotation[1][0], pnpRotation[1][1], pnpRotation[1][2],
            pnpRotation[2][0], pnpRotation[2][1], pnpRotation[2][2]
        ];
        const pnpTx = pnpTranslation[0];
        const pnpTy = pnpTranslation[1];
        const pnpTz = pnpTranslation[2];

        // 第二步：后端变换 (world → camera) - 需要从view2D获取
        const backendRvec = this.view2D && this.view2D.backendRvec ? this.view2D.backendRvec : null;
        const backendTvec = this.view2D && this.view2D.backendTvec ? this.view2D.backendTvec : null;

        let backendRotMatrix = null;
        let backendTx = 0, backendTy = 0, backendTz = 0;

        if (backendRvec && backendTvec) {
            // 将后端的rvec转换为旋转矩阵
            const backendRvecFlat = this.view2D._flattenVector(backendRvec);
            if (backendRvecFlat) {
                const backendRotMatrixObj = this.view2D._rodriguesToMatrix(backendRvecFlat);
                backendRotMatrix = [
                    backendRotMatrixObj[0][0], backendRotMatrixObj[0][1], backendRotMatrixObj[0][2],
                    backendRotMatrixObj[1][0], backendRotMatrixObj[1][1], backendRotMatrixObj[1][2],
                    backendRotMatrixObj[2][0], backendRotMatrixObj[2][1], backendRotMatrixObj[2][2]
                ];
            }
            const backendTvecFlat = this.view2D._flattenVector(backendTvec);
            if (backendTvecFlat) {
                backendTx = backendTvecFlat[0];
                backendTy = backendTvecFlat[1];
                backendTz = backendTvecFlat[2];
            }
        }

        const transformed = new Float32Array(pointsArray.length);

        for (let i = 0; i < pointsArray.length; i += 3) {
            const x = pointsArray[i];
            const y = pointsArray[i + 1];
            const z = pointsArray[i + 2];

            // 第一步：PnP变换到世界坐标
            let worldX = pnpRotMatrix[0] * x + pnpRotMatrix[1] * y + pnpRotMatrix[2] * z + pnpTx;
            let worldY = pnpRotMatrix[3] * x + pnpRotMatrix[4] * y + pnpRotMatrix[5] * z + pnpTy;
            let worldZ = pnpRotMatrix[6] * x + pnpRotMatrix[7] * y + pnpRotMatrix[8] * z + pnpTz;

            // 第二步：后端变换到相机坐标（如果有后端参数）
            if (backendRotMatrix) {
                transformed[i] = backendRotMatrix[0] * worldX + backendRotMatrix[1] * worldY + backendRotMatrix[2] * worldZ + backendTx;
                transformed[i + 1] = backendRotMatrix[3] * worldX + backendRotMatrix[4] * worldY + backendRotMatrix[5] * worldZ + backendTy;
                transformed[i + 2] = backendRotMatrix[6] * worldX + backendRotMatrix[7] * worldY + backendRotMatrix[8] * worldZ + backendTz;
            } else {
                // 如果没有后端参数，仅返回世界坐标（用于诊断）
                transformed[i] = worldX;
                transformed[i + 1] = worldY;
                transformed[i + 2] = worldZ;
            }
        }

        return transformed;
    }

    _applyTransformToPoints(pointsArray, rotation, translation) {
        if (!pointsArray || !rotation || !translation) return null;

        const rotMatrix = [
            rotation[0][0], rotation[0][1], rotation[0][2],
            rotation[1][0], rotation[1][1], rotation[1][2],
            rotation[2][0], rotation[2][1], rotation[2][2]
        ];
        const tx = translation[0];
        const ty = translation[1];
        const tz = translation[2];

        const transformed = new Float32Array(pointsArray.length);

        for (let i = 0; i < pointsArray.length; i += 3) {
            const x = pointsArray[i];
            const y = pointsArray[i + 1];
            const z = pointsArray[i + 2];

            transformed[i] = rotMatrix[0] * x + rotMatrix[1] * y + rotMatrix[2] * z + tx;
            transformed[i + 1] = rotMatrix[3] * x + rotMatrix[4] * y + rotMatrix[5] * z + ty;
            transformed[i + 2] = rotMatrix[6] * x + rotMatrix[7] * y + rotMatrix[8] * z + tz;
        }

        return transformed;
    }

    _collectProsthesisData() {
        if (!this.prosthesisManager) return null;

        const manualMarkers = this.prosthesisManager.getManualProsthesisMarkers();
        const correspondences = Array.isArray(this.prosthesisManager.correspondences)
            ? this.prosthesisManager.correspondences
            : [];
        const frameTransforms = Array.from(this.frameTransforms.entries()).map(([frameIdx, transform]) => ({
            frame_idx: frameIdx,
            rotation: this._cloneMatrix(transform.rotation),
            translation: Array.isArray(transform.translation) ? transform.translation.slice() : transform.translation
        }));

        return {
            manual_markers: manualMarkers,
            correspondences,
            frame_transforms: frameTransforms,
            global_result: this.latestGlobalResult || null,
            last_pnp_result: this.lastPnPResult || null,
            last_icp_result: this.lastICPResult || null
        };
    }

    _applyProsthesisData(data) {
        if (!data || !this.prosthesisManager) return;

        if (Array.isArray(data.manual_markers)) {
            this.prosthesisManager.setProsthesisMarkers(data.manual_markers);
        } else {
            this.prosthesisManager.clearManualProsthesisMarkers();
        }

        if (Array.isArray(data.correspondences)) {
            this.prosthesisManager.importCorrespondences({ correspondences: data.correspondences });
        }

        this.frameTransforms.clear();
        if (Array.isArray(data.frame_transforms)) {
            data.frame_transforms.forEach(item => {
                if (item && Number.isFinite(item.frame_idx)) {
                    this._storeFrameTransform(item.frame_idx, item, true);
                }
            });
        }

        this.lastPnPResult = data.last_pnp_result || null;
        this.lastICPResult = data.last_icp_result || null;
        this.latestGlobalResult = data.global_result || null;
        if (this.registrationPanel) {
            this.registrationPanel.latestGlobalResult = this.latestGlobalResult;
        }

        // 确保2D视图的摄像机参数已设置（这对加载保存的数据很重要）
        console.log('App: 应用假肢数据，重新设置摄像机参数');
        this.updateDatasetInfo();

        this.refreshProsthesisMarkersUI();
        this._applyFrameTransform(this.currentFrameIdx).catch(err => console.error('刷新假肢可视化失败:', err));
    }

    addSelectedMarkersToProsthesisSet() {
        if (!this.prosthesisManager || !this.jointManager) return;
        const selected = Array.from(this.jointManager.getSelectedMarkers ? this.jointManager.getSelectedMarkers() : []);
        if (selected.length === 0) {
            alert('请先在视图中选择需要添加的markers');
            return;
        }
        this.prosthesisManager.addProsthesisMarkers(selected);
        this.refreshProsthesisMarkersUI();
    }

    clearProsthesisMarkerSet() {
        if (!this.prosthesisManager) return;
        const confirmed = window.confirm('确定清空所有假肢markers吗？');
        if (!confirmed) return;
        this.prosthesisManager.clearManualProsthesisMarkers();
        this.refreshProsthesisMarkersUI();
    }

    refreshProsthesisMarkersUI() {
        const listContainer = document.getElementById('prosthesis-marker-list');
        if (!listContainer || !this.prosthesisManager) return;

        const manual = this.prosthesisManager.getManualProsthesisMarkers();
        listContainer.innerHTML = '';

        const markers = manual.length > 0 ? manual : this.prosthesisManager.getProsthesisMarkers();

        if (!markers || markers.length === 0) {
            const placeholder = document.createElement('span');
            placeholder.className = 'placeholder';
            placeholder.textContent = '尚未添加';
            listContainer.appendChild(placeholder);
            return;
        }

        markers.forEach(idx => {
            const item = document.createElement('div');
            item.textContent = `Marker ${idx}`;
            listContainer.appendChild(item);
        });
    }

    /**
     * 从输入框应用帧范围
     */
    async applyFrameRangeFromInputs() {
        if (!this.dataLoader) return;

        const startInput = document.getElementById('input-frame-start');
        const endInput = document.getElementById('input-frame-end');

        if (!startInput || !endInput) return;

        const startValue = parseInt(startInput.value, 10);
        const endValue = parseInt(endInput.value, 10);

        if (Number.isNaN(startValue) || Number.isNaN(endValue)) {
            alert('请输入有效的起止帧号');
            return;
        }

        if (startValue > endValue) {
            alert('起始帧不能大于结束帧');
            return;
        }

        try {
            const { start, end } = this.dataLoader.setFrameRange(startValue, endValue);
            startInput.value = start;
            endInput.value = end;

            this.updateDatasetInfo();
            await this.onFrameChange(0);
        } catch (error) {
            console.error('设置帧范围失败:', error);
            alert(`设置帧范围失败: ${error.message}`);
        }
    }

    /**
     * 切换选择工具
     */
    switchSelectionTool(toolType) {
        console.log(`切换选择工具: ${toolType}`);

        // 更新按钮样式
        const toolClickBtn = document.getElementById('btn-tool-click');
        const toolRectangleBtn = document.getElementById('btn-tool-rectangle');

        if (toolType === 'click') {
            if (toolClickBtn) toolClickBtn.classList.add('active');
            if (toolRectangleBtn) toolRectangleBtn.classList.remove('active');
        } else if (toolType === 'rectangle') {
            if (toolClickBtn) toolClickBtn.classList.remove('active');
            if (toolRectangleBtn) toolRectangleBtn.classList.add('active');
        }

        // 通知视图更新选择模式
        if (this.view3D && this.view3D.setSelectionTool) {
            this.view3D.setSelectionTool(toolType);
        }
        if (this.view2D && this.view2D.setSelectionTool) {
            this.view2D.setSelectionTool(toolType);
        }
    }

    /**
     * 清除所有选择
     */
    clearSelection() {
        console.log('清除所有选择');

        if (this.jointManager) {
            this.jointManager.clearSelection();
        }

        if (this.prosthesisManager) {
            this.prosthesisManager.deselectProsthesisMarker();
        }

        // 更新视图
        if (this.view3D && this.view3D._updateMarkerHighlights) {
            this.view3D._updateMarkerHighlights();
        }
        if (this.view2D && this.view2D.render) {
            this.view2D.render();
        }

        // 更新Joint UI
        if (this.jointUI) {
            this.jointUI.updateAllJointsDisplay();
        }
    }

    /**
     * 获取当前帧数据
     */
    getCurrentFrameData() {
        return this.dataLoader ? this.dataLoader.getCurrentFrameData() : null;
    }

    /**
     * 保存标注数据（导出JSON文件）
     */
    saveAnnotation() {
        if (!this.jointManager) {
            alert('标注管理器未初始化');
            return;
        }

        // 导出标注数据
        const annotationData = this.jointManager.exportAnnotation();
        const prosthesisData = this._collectProsthesisData();
        if (prosthesisData) {
            annotationData.prosthesis = prosthesisData;
        }

        // 创建JSON文件并下载
        const dataStr = JSON.stringify(annotationData, null, 2);
        const blob = new Blob([dataStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);

        const link = document.createElement('a');
        link.href = url;
        link.download = `annotation_frame_${annotationData.frame_idx}.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);

        console.log('标注数据已保存:', annotationData);
        alert('标注数据已保存');
    }

    /**
     * 加载标注数据（从JSON文件）
     */
    loadAnnotation() {
        if (!this.jointManager) {
            alert('标注管理器未初始化');
            return;
        }

        // 创建文件选择器
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';

        input.onchange = (event) => {
            const file = event.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = (e) => {
                try {
                    const annotationData = JSON.parse(e.target.result);

                    // 导入标注数据
                    const success = this.jointManager.importAnnotation(annotationData);

                    if (success) {
                        console.log('标注数据已加载:', annotationData);

                        // 更新UI显示
                        if (this.jointUI) {
                            this.jointUI.updateAllJointsDisplay();
                        }

                        // 更新3D和2D视图
                        if (this.view3D && this.view3D._updateMarkerHighlights) {
                            this.view3D._updateMarkerHighlights();
                        }
                        if (this.view2D && this.view2D.render) {
                            this.view2D.render();
                        }

                        if (annotationData.prosthesis) {
                            this._applyProsthesisData(annotationData.prosthesis);
                        } else {
                            this.frameTransforms.clear();
                            this._applyFrameTransform(this.currentFrameIdx).catch(err => console.error('刷新假肢可视化失败:', err));
                        }

                        alert('标注数据已加载');
                    } else {
                        alert('加载失败：数据格式错误');
                    }
                } catch (error) {
                    console.error('加载标注数据失败:', error);
                    alert('加载失败：文件格式错误');
                }
            };

            reader.readAsText(file);
        };

        input.click();
    }

    /**
     * 导出标注数据（完整项目）
     */
    exportAnnotation() {
        if (!this.jointManager) {
            alert('标注管理器未初始化');
            return;
        }

        // 导出标注数据
        const annotationData = this.jointManager.exportAnnotation();
        const prosthesisData = this._collectProsthesisData();
        if (prosthesisData) {
            annotationData.prosthesis = prosthesisData;
        }

        // 添加更多元数据
        const exportData = {
            ...annotationData,
            dataset_info: this.dataLoader ? this.dataLoader.getInfo() : null,
            export_time: new Date().toISOString(),
            version: '1.0.0'
        };

        // 创建JSON文件并下载
        const dataStr = JSON.stringify(exportData, null, 2);
        const blob = new Blob([dataStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);

        const link = document.createElement('a');
        link.href = url;
        link.download = `full_annotation_export_${Date.now()}.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);

        console.log('完整标注数据已导出:', exportData);
        alert('完整标注数据已导出');
    }
}

// 全局应用实例
let globalApp = null;

/**
 * 获取全局应用实例
 */
function getApp() {
    if (!globalApp) {
        globalApp = new App();
    }
    return globalApp;
}

// ============================================================
// 页面加载时初始化
// ============================================================

window.addEventListener('DOMContentLoaded', async () => {
    console.log('='.repeat(60));
    console.log('统一Mocap+假肢标注工具');
    console.log('='.repeat(60));

    // 初始化应用
    const app = getApp();
    const success = await app.initialize();

    if (success) {
        console.log('✓ 应用启动成功');
    } else {
        console.error('✗ 应用启动失败');
    }
});
