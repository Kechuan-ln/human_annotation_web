/**
 * view_3d.js - 3D视图模块
 *
 * 功能：
 * - 使用Three.js渲染3D marker点云
 * - OrbitControls相机控制
 * - 坐标系可视化
 * - Marker点云更新
 */

class View3D {
    /**
     * 初始化3D视图
     * @param {string} containerId - 容器DOM元素ID
     */
    constructor(containerId = 'canvas-3d-container') {
        this.containerId = containerId;
        this.container = null;

        // Three.js 核心对象
        this.scene = null;
        this.camera = null;
        this.renderer = null;
        this.controls = null;

        // 场景对象
        this.markerPoints = null;        // 人体marker点云
        this.prosthesisPoints = null;    // 假肢marker点云
        this.axesHelper = null;          // 坐标轴
        this.gridHelper = null;          // 地面网格
        this.markerMeshes = [];          // 独立的marker mesh对象数组
        this.jointCenterMeshes = [];     // Joint中心点mesh
        this.jointCenterGeometry = null;
        this.jointCenterMaterial = null;
        this.skeletonLines = null;       // 骨架连接线

        // 当前数据
        this.currentMarkers3D = null;
        this.currentFrame = 0;

        // 交互相关
        this.raycaster = new THREE.Raycaster();
        this.mouse = new THREE.Vector2();
        this.hoveredMarkerIndex = -1;
        this.jointManager = null;  // 引用joint manager
        this.prosthesisManager = null;
        this.selectionTool = 'click';  // 'click' 或 'rectangle'

        // 矩形选择相关
        this.isDrawingRectangle = false;
        this.rectangleStartX = 0;
        this.rectangleStartY = 0;
        this.rectangleEndX = 0;
        this.rectangleEndY = 0;
        this.rectangleOverlay = null;  // Canvas overlay for rectangle

        // 显示选项
        this.showHumanMarkers = true;
        this.showSkeleton = true;
        this.showProsthesisMarkers = true;
        this.showAxes = true;
        this.showGrid = true;

        // 相机默认位置
        this.defaultCameraPosition = new THREE.Vector3(2000, 1500, 3000);
        this.defaultCameraTarget = new THREE.Vector3(0, 1000, 0);

        // 颜色配置
        this.unassignedMarkerColor = this._colorStringToInt(
            typeof UNLABELED_MARKER_COLOR !== 'undefined' ? UNLABELED_MARKER_COLOR : '#1E90FF',
            0x1e90ff
        );
        this.selectedMarkerColor = this._colorStringToInt(
            typeof SELECTED_MARKER_HIGHLIGHT_COLOR !== 'undefined' ? SELECTED_MARKER_HIGHLIGHT_COLOR : '#FFFF00',
            0xffff00
        );
        this.jointCenterColor = this._colorStringToInt(
            typeof JOINT_CENTER_COLOR !== 'undefined' ? JOINT_CENTER_COLOR : '#00FF00',
            0x00ff00
        );

        // 假肢可视化
        this.prosthesisGeometry = null;
        this.prosthesisMesh = null;
        this.prosthesisMaterial = null;
        this.prosthesisMeshPath = (typeof DATA_PATHS !== 'undefined' && DATA_PATHS.STL_MESH)
            ? DATA_PATHS.STL_MESH
            : 'assets/mesh/xiborgnu.STL';
        this.prosthesisLoadPromise = null;

        console.log('View3D: 构造函数完成');
    }

    /**
     * 初始化Three.js场景
     */
    initialize() {
        console.log('View3D: 开始初始化...');

        this.container = document.getElementById(this.containerId);
        if (!this.container) {
            console.error(`View3D: 未找到容器 #${this.containerId}`);
            return false;
        }

        // 1. 创建场景
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x1a1a1a);

        // 2. 创建相机
        const width = this.container.clientWidth;
        const height = this.container.clientHeight;
        this.camera = new THREE.PerspectiveCamera(
            50,                    // FOV
            width / height,        // 纵横比
            10,                    // 近裁剪面
            20000                  // 远裁剪面
        );
        this.camera.position.copy(this.defaultCameraPosition);
        this.camera.lookAt(this.defaultCameraTarget);

        // 3. 创建渲染器
        this.renderer = new THREE.WebGLRenderer({
            antialias: true,
            alpha: true
        });
        this.renderer.setSize(width, height);
        this.renderer.setPixelRatio(window.devicePixelRatio);
        this.container.appendChild(this.renderer.domElement);

        // 4. 添加OrbitControls
        this.controls = new THREE.OrbitControls(this.camera, this.renderer.domElement);
        this.controls.target.copy(this.defaultCameraTarget);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.05;
        this.controls.screenSpacePanning = false;
        this.controls.minDistance = 100;
        this.controls.maxDistance = 10000;
        this.controls.maxPolarAngle = Math.PI;

        // 5. 添加灯光
        this._setupLights();

        // 6. 添加坐标系
        this._setupCoordinateSystem();

        // 7. 创建marker点云对象
        this._createMarkerPoints();

        // 8. 设置窗口resize处理
        window.addEventListener('resize', () => this.onWindowResize());

        // 9. 设置鼠标交互事件
        this._setupMouseEvents();

        // 10. 开始渲染循环
        this.animate();

        console.log('View3D: 初始化完成');
        return true;
    }

    /**
     * 设置Joint Manager引用
     * @param {JointManager} jointManager
     */
    setJointManager(jointManager) {
        this.jointManager = jointManager;
    }

    /**
     * 设置Prosthesis Manager引用
     * @param {ProsthesisManager} prosthesisManager
     */
    setProsthesisManager(prosthesisManager) {
        this.prosthesisManager = prosthesisManager;
    }

    /**
     * 设置Prosthesis Manager引用
     * @param {ProsthesisManager} prosthesisManager
     */
    setProsthesisManager(prosthesisManager) {
        this.prosthesisManager = prosthesisManager;
    }

    /**
     * 设置选择工具
     */
    setSelectionTool(toolType) {
        this.selectionTool = toolType;
        console.log(`View3D: 选择工具切换到 ${toolType}`);

        // 根据工具类型启用/禁用OrbitControls
        if (this.controls) {
            if (toolType === 'rectangle') {
                // 矩形选择模式：禁用OrbitControls，避免与拖动冲突
                this.controls.enabled = false;
                console.log('View3D: OrbitControls已禁用（矩形选择模式）');
            } else {
                // 点击选择模式：启用OrbitControls
                this.controls.enabled = true;
                console.log('View3D: OrbitControls已启用（点击选择模式）');
            }
        }

        // 创建或移除canvas overlay用于绘制矩形
        if (toolType === 'rectangle' && !this.rectangleOverlay) {
            this._createRectangleOverlay();
        }
    }

    /**
     * 创建canvas overlay用于绘制矩形选择框
     */
    _createRectangleOverlay() {
        const container = document.getElementById(this.containerId);
        if (!container) return;

        // 创建overlay canvas
        this.rectangleOverlay = document.createElement('canvas');
        this.rectangleOverlay.style.position = 'absolute';
        this.rectangleOverlay.style.top = '0';
        this.rectangleOverlay.style.left = '0';
        this.rectangleOverlay.style.pointerEvents = 'none';  // 不拦截鼠标事件
        this.rectangleOverlay.width = container.clientWidth;
        this.rectangleOverlay.height = container.clientHeight;
        container.appendChild(this.rectangleOverlay);
    }

    /**
     * 设置鼠标交互事件
     */
    _setupMouseEvents() {
        const canvas = this.renderer.domElement;

        // 鼠标移动事件 - 用于hover高亮和矩形绘制
        canvas.addEventListener('mousemove', (event) => {
            this._onMouseMove(event);
        }, false);

        // 鼠标点击事件 - 用于选择marker
        canvas.addEventListener('click', (event) => {
            this._onMouseClick(event);
        }, false);

        // 鼠标按下事件 - 用于矩形选择
        canvas.addEventListener('mousedown', (event) => {
            this._onMouseDown(event);
        }, false);

        // 鼠标释放事件 - 用于矩形选择
        canvas.addEventListener('mouseup', (event) => {
            this._onMouseUp(event);
        }, false);

        console.log('View3D: 鼠标交互事件已设置');
    }

    /**
     * 鼠标移动处理 - hover高亮和矩形绘制
     */
    _onMouseMove(event) {
        const rect = this.renderer.domElement.getBoundingClientRect();

        // 如果正在绘制矩形（矩形选择模式）
        if (this.isDrawingRectangle && this.selectionTool === 'rectangle') {
            this.rectangleEndX = event.clientX - rect.left;
            this.rectangleEndY = event.clientY - rect.top;
            this._drawRectangleOnOverlay();
            return;
        }

        // 点击模式下的hover高亮
        if (this.selectionTool === 'click') {
            // 计算归一化设备坐标 (-1 to +1)
            this.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
            this.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

            // Raycasting检测
            this.raycaster.setFromCamera(this.mouse, this.camera);
            const intersects = this.raycaster.intersectObjects(this.markerMeshes, false);

            // 更新hover状态
            const previousHovered = this.hoveredMarkerIndex;
            this.hoveredMarkerIndex = -1;

            if (intersects.length > 0) {
                const markerMesh = intersects[0].object;
                this.hoveredMarkerIndex = markerMesh.userData.markerIndex;
            }

            // 如果hover变化，更新显示
            if (previousHovered !== this.hoveredMarkerIndex) {
                this._updateMarkerHighlights();
            }
        }
    }

    /**
     * 在overlay canvas上绘制矩形选择框
     */
    _drawRectangleOnOverlay() {
        if (!this.rectangleOverlay) return;

        const ctx = this.rectangleOverlay.getContext('2d');
        ctx.clearRect(0, 0, this.rectangleOverlay.width, this.rectangleOverlay.height);

        const width = this.rectangleEndX - this.rectangleStartX;
        const height = this.rectangleEndY - this.rectangleStartY;

        // 绘制矩形边框
        ctx.strokeStyle = '#00ffff';  // 青色
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);  // 虚线
        ctx.strokeRect(this.rectangleStartX, this.rectangleStartY, width, height);

        // 绘制半透明填充
        ctx.fillStyle = 'rgba(0, 255, 255, 0.1)';
        ctx.fillRect(this.rectangleStartX, this.rectangleStartY, width, height);

        // 恢复实线
        ctx.setLineDash([]);
    }

    /**
     * 鼠标点击处理 - 选择marker
     */
    _onMouseClick(event) {
        // 计算归一化设备坐标
        const rect = this.renderer.domElement.getBoundingClientRect();
        this.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        this.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

        // Raycasting检测
        this.raycaster.setFromCamera(this.mouse, this.camera);
        const intersects = this.raycaster.intersectObjects(this.markerMeshes, false);

        if (intersects.length > 0) {
            const markerMesh = intersects[0].object;
            const markerIndex = markerMesh.userData.markerIndex;

            console.log(`View3D: 点击了 marker ${markerIndex}`);

            // 调用joint manager选择/取消选择marker
            if (this.jointManager) {
                if (this.jointManager.isMarkerSelected(markerIndex)) {
                    this.jointManager.deselectMarker(markerIndex);
                    console.log(`View3D: 取消选择 marker ${markerIndex}`);
                } else {
                    // 检查Ctrl键是否按下（多选）
                    if (event.ctrlKey || event.metaKey) {
                        this.jointManager.selectMarker(markerIndex);
                        console.log(`View3D: 多选 marker ${markerIndex}`);
                    } else {
                        // 单选：清空之前的选择
                        this.jointManager.clearSelection();
                        this.jointManager.selectMarker(markerIndex);
                        console.log(`View3D: 单选 marker ${markerIndex}`);
                    }
                }

                // 更新UI显示
                this._updateMarkerHighlights();

                // 通知joint UI更新
                if (window.getJointUI) {
                    const jointUI = window.getJointUI();
                    if (jointUI) {
                        jointUI.updateAllJointsDisplay();
                    }
                }

                this._maybeSelectProsthesisMarker(markerIndex, event);
            }
        } else {
            // 点击空白处，清空选择
            if (this.jointManager && !event.ctrlKey && !event.metaKey) {
                this.jointManager.clearSelection();
                this._updateMarkerHighlights();

                if (window.getJointUI) {
                    const jointUI = window.getJointUI();
                    if (jointUI) {
                        jointUI.updateAllJointsDisplay();
                    }
                }
            }

            if (this.prosthesisManager && this._isProsthesisModeActive()) {
                this.prosthesisManager.deselectProsthesisMarker();
            }
        }
    }

    /**
     * 鼠标按下处理 - 开始矩形选择
     */
    _onMouseDown(event) {
        if (this.selectionTool !== 'rectangle') return;

        const rect = this.renderer.domElement.getBoundingClientRect();
        this.rectangleStartX = event.clientX - rect.left;
        this.rectangleStartY = event.clientY - rect.top;
        this.rectangleEndX = this.rectangleStartX;
        this.rectangleEndY = this.rectangleStartY;
        this.isDrawingRectangle = true;

        console.log('View3D: 开始矩形选择');
    }

    /**
     * 鼠标释放处理 - 完成矩形选择
     */
    _onMouseUp(event) {
        if (this.selectionTool !== 'rectangle') return;
        if (!this.isDrawingRectangle) return;
        if (!this.jointManager) return;

        this.isDrawingRectangle = false;

        // 清除overlay canvas的矩形
        if (this.rectangleOverlay) {
            const ctx = this.rectangleOverlay.getContext('2d');
            ctx.clearRect(0, 0, this.rectangleOverlay.width, this.rectangleOverlay.height);
        }

        // 计算矩形边界
        const minX = Math.min(this.rectangleStartX, this.rectangleEndX);
        const maxX = Math.max(this.rectangleStartX, this.rectangleEndX);
        const minY = Math.min(this.rectangleStartY, this.rectangleEndY);
        const maxY = Math.max(this.rectangleStartY, this.rectangleEndY);

        // 查找矩形内的markers（将3D点投影到屏幕空间）
        const selectedMarkers = [];
        const rect = this.renderer.domElement.getBoundingClientRect();

        this.markerMeshes.forEach(mesh => {
            const markerIndex = mesh.userData.markerIndex;

            // 将3D位置投影到屏幕空间
            const vector = new THREE.Vector3();
            vector.setFromMatrixPosition(mesh.matrixWorld);
            vector.project(this.camera);

            // 转换为屏幕坐标
            const screenX = (vector.x + 1) / 2 * rect.width;
            const screenY = (-vector.y + 1) / 2 * rect.height;

            // 检查是否在矩形内
            if (screenX >= minX && screenX <= maxX && screenY >= minY && screenY <= maxY) {
                selectedMarkers.push(markerIndex);
            }
        });

        if (selectedMarkers.length > 0) {
            console.log(`View3D: 矩形选中了 ${selectedMarkers.length} 个markers: ${selectedMarkers.join(', ')}`);

            // 根据是否按住Ctrl键决定是多选还是单选
            if (!event.ctrlKey && !event.metaKey) {
                this.jointManager.clearSelection();
            }

            // 添加所有选中的markers
            selectedMarkers.forEach(markerIndex => {
                this.jointManager.selectMarker(markerIndex);
            });

            // 更新UI显示
            this._updateMarkerHighlights();

            // 通知joint UI更新
            if (window.getJointUI) {
                const jointUI = window.getJointUI();
                if (jointUI) {
                    jointUI.updateAllJointsDisplay();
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
     * 设置灯光
     */
    _setupLights() {
        // 环境光
        const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
        this.scene.add(ambientLight);

        // 主方向光
        const dirLight1 = new THREE.DirectionalLight(0xffffff, 0.5);
        dirLight1.position.set(1, 1, 1);
        this.scene.add(dirLight1);

        // 辅助方向光
        const dirLight2 = new THREE.DirectionalLight(0xffffff, 0.3);
        dirLight2.position.set(-1, -1, -1);
        this.scene.add(dirLight2);
    }

    /**
     * 设置坐标系
     */
    _setupCoordinateSystem() {
        // 坐标轴（X=红, Y=绿, Z=蓝）
        this.axesHelper = new THREE.AxesHelper(1000);
        this.scene.add(this.axesHelper);

        // 地面网格
        this.gridHelper = new THREE.GridHelper(4000, 40, 0x444444, 0x222222);
        this.gridHelper.position.y = 0;
        this.scene.add(this.gridHelper);
    }

    /**
     * 创建marker点云对象
     */
    _createMarkerPoints() {
        // 人体markers（绿色）
        const humanGeometry = new THREE.BufferGeometry();
        const humanMaterial = new THREE.PointsMaterial({
            color: 0x00ff00,
            size: 15,
            sizeAttenuation: true,
            transparent: true,
            opacity: 0.8
        });
        this.markerPoints = new THREE.Points(humanGeometry, humanMaterial);
        this.scene.add(this.markerPoints);

        // 假肢markers（橙色）
        const prosthesisGeometry = new THREE.BufferGeometry();
        const prosthesisMaterial = new THREE.PointsMaterial({
            color: 0xff6600,
            size: 15,
            sizeAttenuation: true,
            transparent: true,
            opacity: 0.8
        });
        this.prosthesisPoints = new THREE.Points(prosthesisGeometry, prosthesisMaterial);
        this.scene.add(this.prosthesisPoints);
    }

    /**
     * 更新marker点云数据
     * @param {Array} markers3D - 3D marker数组 [[x,y,z], null, ...]
     * @param {number} frameIdx - 帧索引
     */
    updateMarkers(markers3D, frameIdx) {
        if (!markers3D) {
            console.warn('View3D: markers3D为空');
            return;
        }

        this.currentMarkers3D = markers3D;
        this.currentFrame = frameIdx;

        // 清除旧的marker meshes
        this.markerMeshes.forEach(mesh => {
            this.scene.remove(mesh);
            mesh.geometry.dispose();
            mesh.material.dispose();
        });
        this.markerMeshes = [];

        // 创建新的marker meshes
        let validCount = 0;
        const sphereGeometry = new THREE.SphereGeometry(10, 8, 8);  // 共享几何体

        for (let i = 0; i < markers3D.length; i++) {
            const marker = markers3D[i];
            if (marker !== null && Array.isArray(marker) && marker.length === 3) {
                // 创建marker mesh
                const material = new THREE.MeshLambertMaterial({
                    color: this.unassignedMarkerColor,  // 默认颜色（未分配）
                    transparent: true,
                    opacity: 0.8
                });

                const mesh = new THREE.Mesh(sphereGeometry, material);
                mesh.position.set(marker[0], marker[1], marker[2]);
                mesh.userData.markerIndex = i;  // 保存marker索引

                this.scene.add(mesh);
                this.markerMeshes.push(mesh);
                validCount++;
            }
        }

        // 更新高亮显示
        this._updateMarkerHighlights();

        // 更新统计信息
        this.updateStats(validCount);

        console.log(`View3D: Frame ${frameIdx} - ${validCount} markers`);
    }

    /**
     * 更新marker高亮显示
     */
    _updateMarkerHighlights() {
        if (!this.jointManager) return;

        this.markerMeshes.forEach(mesh => {
            const markerIndex = mesh.userData.markerIndex;
            const isSelected = this.jointManager.isMarkerSelected(markerIndex);
            const isHovered = (markerIndex === this.hoveredMarkerIndex);
            const assignedJoint = this._getMarkerAssignedJoint(markerIndex);

            // 确定颜色和大小
            let color, scale;

            if (isSelected) {
                // 选中状态：高亮
                color = this.selectedMarkerColor;
                scale = 1.5;
            } else if (assignedJoint !== null) {
                // 已分配给joint：使用joint的颜色
                const jointColor = getJointColor(assignedJoint);
                color = this._colorStringToInt(jointColor, this.unassignedMarkerColor);
                scale = 1.2;
            } else if (isHovered) {
                // Hover状态：白色
                color = 0xffffff;
                scale = 1.3;
            } else {
                // 默认状态：未分配颜色
                color = this.unassignedMarkerColor;
                scale = 1.0;
            }

            // 更新材质颜色
            mesh.material.color.setHex(color);

            // 更新缩放
            mesh.scale.set(scale, scale, scale);
        });

        // 更新骨架连接
        this._updateSkeleton();
        this._updateJointCentersVisualization();
    }

    /**
     * 在假肢配准模式下尝试设置假肢marker
     * @param {number} markerIndex
     * @param {MouseEvent} event
     * @private
     */
    _maybeSelectProsthesisMarker(markerIndex, event) {
        if (!this.prosthesisManager) return;
        if (!this._isProsthesisModeActive()) return;
        if (event && (event.ctrlKey || event.metaKey)) return;

        const success = this.prosthesisManager.selectProsthesisMarker(markerIndex);
        if (success) {
            console.log(`View3D: 设定假肢marker ${markerIndex}`);
        }
    }

    /**
     * 是否处于假肢配准模式
     * @returns {boolean}
     * @private
     */
    _isProsthesisModeActive() {
        if (typeof window === 'undefined') return false;
        const appInstance = window.__annotationApp || null;
        if (!appInstance) return false;

        const modes = UI_CONFIG && UI_CONFIG.MODES ? UI_CONFIG.MODES : {};
        const targetMode = modes.PROSTHESIS_REGISTRATION || 'PROSTHESIS_REGISTRATION';
        return appInstance.currentMode === targetMode;
    }

    /**
     * 更新骨架连接线
     */
    _updateSkeleton() {
        if (!this.jointManager || !this.currentMarkers3D) return;

        // 当隐藏Skeleton时，确保移除已有的线段
        if (!this.showSkeleton) {
            if (this.skeletonLines) {
                this.scene.remove(this.skeletonLines);
                this.skeletonLines.geometry.dispose();
                this.skeletonLines.material.dispose();
                this.skeletonLines = null;
            }
            return;
        }

        // 移除旧的骨架线
        if (this.skeletonLines) {
            this.scene.remove(this.skeletonLines);
            this.skeletonLines.geometry.dispose();
            this.skeletonLines.material.dispose();
        }

        // 构建骨架线条
        const positions = [];
        const colors = [];
        const skeletonConnections = getSkeletonConnections();  // 从joints.js获取连接定义

        const skeletonColor = (typeof SKELETON_COMPLETE_COLOR !== 'undefined') ? SKELETON_COMPLETE_COLOR : '#00FF00';
        const skeletonColorThree = new THREE.Color(skeletonColor);

        for (const [jointId1, jointId2] of skeletonConnections) {
            // 获取两个joint的中心点
            const center1 = this.jointManager.getJointCenter(jointId1);
            const center2 = this.jointManager.getJointCenter(jointId2);

            if (center1 && center2 &&
                Array.isArray(center1) && center1.length === 3 &&
                Array.isArray(center2) && center2.length === 3) {

                // 添加线段的两个端点（使用joint中心点）
                positions.push(center1[0], center1[1], center1[2]);
                positions.push(center2[0], center2[1], center2[2]);

                colors.push(skeletonColorThree.r, skeletonColorThree.g, skeletonColorThree.b);
                colors.push(skeletonColorThree.r, skeletonColorThree.g, skeletonColorThree.b);
            }
        }

        // 创建骨架线条对象
        if (positions.length > 0) {
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
            geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

            const material = new THREE.LineBasicMaterial({
                vertexColors: true,
                linewidth: 3,  // 注意：WebGL限制，某些平台可能不支持>1
                transparent: true,
                opacity: 0.8
            });

            this.skeletonLines = new THREE.LineSegments(geometry, material);
            this.scene.add(this.skeletonLines);
        }
    }

    /**
     * 更新joint中心点可视化
     */
    _updateJointCentersVisualization() {
        if (!this.scene) return;

        this._clearJointCenterMeshes();

        if (!this.jointManager || !this.showSkeleton) return;

        const joints = typeof getAllJoints === 'function' ? getAllJoints() : [];
        if (!joints || joints.length === 0) return;

        if (!this.jointCenterGeometry) {
            this.jointCenterGeometry = new THREE.SphereGeometry(20, 16, 16);
        }

        if (!this.jointCenterMaterial) {
            this.jointCenterMaterial = new THREE.MeshBasicMaterial({
                color: this.jointCenterColor,
                transparent: true,
                opacity: 0.85
            });
        }

        joints.forEach(joint => {
            const center = this.jointManager.getJointCenter(joint.id);
            if (!center) return;

            const mesh = new THREE.Mesh(this.jointCenterGeometry, this.jointCenterMaterial);
            mesh.position.set(center[0], center[1], center[2]);
            mesh.userData.jointId = joint.id;
            this.scene.add(mesh);
            this.jointCenterMeshes.push(mesh);
        });
    }

    /**
     * 清空joint中心点mesh
     */
    _clearJointCenterMeshes() {
        if (!this.jointCenterMeshes || this.jointCenterMeshes.length === 0) return;
        this.jointCenterMeshes.forEach(mesh => {
            this.scene.remove(mesh);
        });
        this.jointCenterMeshes = [];
    }

    /**
     * 加载假肢mesh几何
     */
    async _ensureProsthesisGeometry() {
        if (this.prosthesisGeometry) {
            return this.prosthesisGeometry;
        }
        if (this.prosthesisLoadPromise) {
            return this.prosthesisLoadPromise;
        }

        this.prosthesisLoadPromise = new Promise((resolve, reject) => {
            const loader = new THREE.STLLoader();
            loader.load(
                this.prosthesisMeshPath,
                (geometry) => {
                    this.prosthesisGeometry = geometry;
                    resolve(geometry);
                },
                undefined,
                (error) => {
                    console.error('View3D: 假肢mesh加载失败', error);
                    reject(error);
                }
            );
        });

        return this.prosthesisLoadPromise;
    }

    /**
     * 在3D视图中显示假肢位置
     * @param {Object} transformResult
     */
    async showProsthesisTransform(transformResult) {
        try {
            const geometry = await this._ensureProsthesisGeometry();
            if (!geometry) return;

            if (!this.prosthesisMesh) {
                this.prosthesisMaterial = new THREE.MeshPhongMaterial({
                    color: 0xffa500,
                    transparent: true,
                    opacity: 0.35,
                    side: THREE.DoubleSide
                });
                this.prosthesisMesh = new THREE.Mesh(geometry, this.prosthesisMaterial);
                this.prosthesisMesh.matrixAutoUpdate = false;
                this.scene.add(this.prosthesisMesh);
            }

            const matrix = this._matrixFromTransform(transformResult.rotation, transformResult.translation);
            this.prosthesisMesh.matrix.copy(matrix);
            this.prosthesisMesh.visible = true;
        } catch (error) {
            console.error('View3D: 无法显示假肢位置', error);
        }
    }

    hideProsthesisMesh() {
        if (this.prosthesisMesh) {
            this.prosthesisMesh.visible = false;
        }
    }

    /**
     * 获取采样后的假肢mesh点云
     * @param {number} maxPoints
     * @returns {Float32Array|null}
     */
    getSampledProsthesisPoints(maxPoints = 2000) {
        if (!this.prosthesisGeometry || !this.prosthesisGeometry.attributes || !this.prosthesisGeometry.attributes.position) {
            return null;
        }

        const positions = this.prosthesisGeometry.attributes.position.array;
        const totalPoints = positions.length / 3;
        if (totalPoints === 0) return null;

        const step = Math.max(1, Math.floor(totalPoints / maxPoints));
        const estimatedCount = Math.ceil(totalPoints / step);
        const sampled = new Float32Array(estimatedCount * 3);
        let writeIndex = 0;

        for (let i = 0; i < totalPoints; i += step) {
            sampled[writeIndex++] = positions[i * 3];
            sampled[writeIndex++] = positions[i * 3 + 1];
            sampled[writeIndex++] = positions[i * 3 + 2];
        }

        return sampled.length === writeIndex ? sampled : sampled.slice(0, writeIndex);
    }

    /**
     * 获取采样的假肢三角形（用于2D投影）
     * STL格式每3个顶点形成一个三角形，按顺序排列
     * @param {number} maxTriangles - 最多采样的三角形数 (默认2000)
     * @returns {Object|null} {positions: Float32Array, triangles: Uint32Array} 或 null
     */
    getSampledProsthesisTriangles(maxTriangles = 2000) {
        if (!this.prosthesisGeometry || !this.prosthesisGeometry.attributes || !this.prosthesisGeometry.attributes.position) {
            return null;
        }

        const positions = this.prosthesisGeometry.attributes.position.array;
        const totalPoints = positions.length / 3;
        const totalTriangles = totalPoints / 3;
        if (totalTriangles === 0) return null;

        // 计算采样步长（按三角形采样）
        const step = Math.max(1, Math.floor(totalTriangles / maxTriangles));
        const sampledTriangleCount = Math.ceil(totalTriangles / step);

        // 采样三角形索引（每个三角形有3个顶点）
        const sampledTriangles = new Uint32Array(sampledTriangleCount * 3);
        let writeIndex = 0;

        for (let t = 0; t < totalTriangles; t += step) {
            // 三角形 t 的三个顶点索引
            const v0 = t * 3;
            const v1 = t * 3 + 1;
            const v2 = t * 3 + 2;
            sampledTriangles[writeIndex++] = v0;
            sampledTriangles[writeIndex++] = v1;
            sampledTriangles[writeIndex++] = v2;
        }

        return {
            positions: positions,
            triangles: sampledTriangles.length === writeIndex ? sampledTriangles : sampledTriangles.slice(0, writeIndex)
        };
    }

    _matrixFromTransform(rotation, translation) {
        if (!rotation || !translation) return new THREE.Matrix4();
        const r = rotation;
        const t = translation;
        const matrix = new THREE.Matrix4();
        matrix.set(
            r[0][0], r[0][1], r[0][2], t[0],
            r[1][0], r[1][1], r[1][2], t[1],
            r[2][0], r[2][1], r[2][2], t[2],
            0,       0,       0,       1
        );
        return matrix;
    }

    /**
     * 获取marker分配的joint ID
     * @param {number} markerIndex
     * @returns {number|null} joint ID或null
     */
    _getMarkerAssignedJoint(markerIndex) {
        if (!this.jointManager) return null;
        if (typeof this.jointManager.getMarkerAssignedJoint === 'function') {
            return this.jointManager.getMarkerAssignedJoint(markerIndex);
        }
        return null;
    }

    /**
     * 将颜色字符串转换为整数（0xRRGGBB）
     * @param {string} colorString
     * @param {number} fallback
     * @returns {number}
     * @private
     */
    _colorStringToInt(colorString, fallback) {
        if (typeof colorString !== 'string') {
            return fallback;
        }

        const normalized = colorString.trim().replace(/^#/, '').replace(/^0x/i, '');
        const value = parseInt(normalized, 16);
        return Number.isNaN(value) ? fallback : value;
    }

    /**
     * 更新统计信息显示
     * @param {number} count - marker数量
     */
    updateStats(count) {
        const statsElement = document.getElementById('stats-3d');
        if (statsElement) {
            statsElement.textContent = `Markers: ${count}`;
        }
    }

    /**
     * 重置相机到默认位置
     */
    resetCamera() {
        this.camera.position.copy(this.defaultCameraPosition);
        this.controls.target.copy(this.defaultCameraTarget);
        this.controls.update();
        console.log('View3D: 相机已重置');
    }

    /**
     * 窗口resize处理
     */
    onWindowResize() {
        if (!this.container) return;

        const width = this.container.clientWidth;
        const height = this.container.clientHeight;

        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();

        this.renderer.setSize(width, height);
    }

    /**
     * 渲染循环
     */
    animate() {
        requestAnimationFrame(() => this.animate());

        if (this.controls) {
            this.controls.update();
        }

        if (this.renderer && this.scene && this.camera) {
            this.renderer.render(this.scene, this.camera);
        }
    }

    /**
     * 设置显示选项
     */
    setShowHumanMarkers(show) {
        this.showHumanMarkers = show;
        if (this.markerPoints) {
            this.markerPoints.visible = show;
        }
        if (Array.isArray(this.markerMeshes)) {
            this.markerMeshes.forEach(mesh => { mesh.visible = show; });
        }
    }

    setShowSkeleton(show) {
        this.showSkeleton = show;
        // 立即应用到当前可视化
        this._updateSkeleton();
        this._updateJointCentersVisualization();
    }

    setShowProsthesisMarkers(show) {
        this.showProsthesisMarkers = show;
        if (this.prosthesisPoints) {
            this.prosthesisPoints.visible = show;
        }
    }

    setShowAxes(show) {
        this.showAxes = show;
        if (this.axesHelper) {
            this.axesHelper.visible = show;
        }
    }

    setShowGrid(show) {
        this.showGrid = show;
        if (this.gridHelper) {
            this.gridHelper.visible = show;
        }
    }

    /**
     * 销毁3D视图（清理资源）
     */
    dispose() {
        // 停止渲染循环
        if (this.renderer) {
            this.renderer.dispose();
        }

        // 清理几何体和材质
        if (this.markerPoints) {
            this.markerPoints.geometry.dispose();
            this.markerPoints.material.dispose();
        }

        if (this.prosthesisPoints) {
            this.prosthesisPoints.geometry.dispose();
            this.prosthesisPoints.material.dispose();
        }

        // 移除DOM元素
        if (this.container && this.renderer) {
            this.container.removeChild(this.renderer.domElement);
        }

        console.log('View3D: 资源已清理');
    }
}

// 全局实例（单例模式）
let _view3DInstance = null;

/**
 * 获取View3D单例
 */
function getView3D() {
    if (_view3DInstance === null) {
        _view3DInstance = new View3D();
    }
    return _view3DInstance;
}

/**
 * 初始化View3D
 */
function initializeView3D() {
    const view3D = getView3D();
    return view3D.initialize();
}
