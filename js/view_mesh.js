/**
 * view_mesh.js - 假肢Mesh视图
 *
 * 功能：
 * - 加载并渲染假肢STL模型
 * - OrbitControls交互
 * - 点击Mesh表面建立对应点
 * - 显示/隐藏mesh与对应点
 */

class ViewMesh {
    constructor(containerId = 'canvas-mesh-container') {
        this.containerId = containerId;
        this.container = null;

        // Three.js核心对象
        this.scene = null;
        this.camera = null;
        this.renderer = null;
        this.controls = null;
        this.animationId = null;

        // Mesh及关联对象
        this.meshObject = null;
        this.meshBoundingBox = null;
        this.meshPath = this._resolveMeshPath();
        this.meshVisible = true;
        this.meshColor = this._colorStringToHex(typeof MESH_COLOR !== 'undefined' ? MESH_COLOR : '#ff6b00', 0xff6b00);
        this.meshOpacity = (typeof MESH_OPACITY !== 'undefined') ? MESH_OPACITY : 0.7;
        this.correspondenceColor = this._colorStringToHex(
            typeof MESH_CORRESPONDENCE_POINT_COLOR !== 'undefined' ? MESH_CORRESPONDENCE_POINT_COLOR : '#ff0000',
            0xff0000
        );
        this.correspondenceMarkers = [];
        this.correspondenceGeometry = null;
        this.correspondenceMaterial = null;
        this.lastHitMarker = null;

        // 交互
        this.raycaster = new THREE.Raycaster();
        this.mouse = new THREE.Vector2();
        this.isInitialized = false;

        // 外部依赖
        this.prosthesisManager = null;
        this.jointManager = null;

        console.log('ViewMesh: 构造完成');
    }

    /**
     * 初始化视图
     */
    initialize() {
        this.container = document.getElementById(this.containerId);
        if (!this.container) {
            console.error(`ViewMesh: 未找到容器 #${this.containerId}`);
            return false;
        }

        // 创建场景
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x111111);

        // 创建相机
        const { width, height } = this._getContainerSize();
        this.camera = new THREE.PerspectiveCamera(45, width / height, 1, 100000);
        this.camera.position.set(500, 500, 800);

        // 渲染器
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        this.renderer.setSize(width, height);
        this.renderer.setPixelRatio(window.devicePixelRatio);
        this.container.appendChild(this.renderer.domElement);

        // 控制器
        this.controls = new THREE.OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.08;
        this.controls.minDistance = 100;
        this.controls.maxDistance = 10000;

        // 灯光
        this._setupLights();

        // 监听事件
        window.addEventListener('resize', () => this.onWindowResize());
        this.renderer.domElement.addEventListener('click', (event) => this._onClick(event));

        // 加载Mesh
        this._loadMesh();

        // 开始渲染循环
        this.animate();
        this.isInitialized = true;
        console.log('ViewMesh: 初始化完成');
        return true;
    }

    /**
     * 设置Joint Manager（保留占位，后续可用于显示参考信息）
     */
    setJointManager(jointManager) {
        this.jointManager = jointManager;
    }

    /**
     * 设置假肢管理器
     */
    setProsthesisManager(prosthesisManager) {
        this.prosthesisManager = prosthesisManager;
        this.refreshCorrespondenceMarkers();
    }

    /**
     * 设置mesh可见性
     */
    setVisible(visible) {
        this.meshVisible = visible;
        if (this.meshObject) {
            this.meshObject.visible = visible;
        }
        if (this.renderer && this.renderer.domElement) {
            this.renderer.domElement.style.visibility = visible ? 'visible' : 'hidden';
            this.renderer.domElement.style.pointerEvents = visible ? 'auto' : 'none';
        }
    }

    /**
     * 刷新对应点显示
     */
    refreshCorrespondenceMarkers(correspondences = null) {
        const data = Array.isArray(correspondences)
            ? correspondences
            : (this.prosthesisManager ? this.prosthesisManager.correspondences : []);

        // 清除旧标记
        this.correspondenceMarkers.forEach(marker => {
            this.scene.remove(marker);
        });
        this.correspondenceMarkers = [];

        if (!data || data.length === 0) {
            this._updateStats(0);
            return;
        }

        if (!this.correspondenceGeometry) {
            this.correspondenceGeometry = new THREE.SphereGeometry(10, 12, 12);
        }
        if (!this.correspondenceMaterial) {
            this.correspondenceMaterial = new THREE.MeshBasicMaterial({
                color: this.correspondenceColor
            });
        }

        data.forEach(item => {
            if (!item) return;
            const src = (Array.isArray(item.mesh_point_local) && item.mesh_point_local.length === 3)
                ? item.mesh_point_local
                : item.mesh_point_3d;
            if (!Array.isArray(src)) return;
            const [x, y, z] = src;
            const marker = new THREE.Mesh(this.correspondenceGeometry, this.correspondenceMaterial);
            marker.position.set(x, y, z);
            marker.userData.marker_idx = item.marker_idx;
            this.scene.add(marker);
            this.correspondenceMarkers.push(marker);
        });

        this._updateStats(data.length);
    }

    /**
     * 渲染循环
     */
    animate() {
        if (!this.renderer || !this.scene || !this.camera) {
            return;
        }

        this.animationId = requestAnimationFrame(() => this.animate());
        if (this.controls) {
            this.controls.update();
        }
        this.renderer.render(this.scene, this.camera);
    }

    /**
     * 窗口尺寸变化
     */
    onWindowResize() {
        if (!this.camera || !this.renderer) return;

        const { width, height } = this._getContainerSize();
        if (width === 0 || height === 0) return;

        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(width, height);
    }

    /**
     * 释放资源
     */
    dispose() {
        cancelAnimationFrame(this.animationId);
        if (this.renderer) {
            this.renderer.dispose();
        }
        if (this.meshObject) {
            this.meshObject.geometry.dispose();
            this.meshObject.material.dispose();
        }
        this._clearCorrespondenceResources();
    }

    // ---------------------------------------------------------------------
    // 内部方法
    // ---------------------------------------------------------------------

    _setupLights() {
        const ambient = new THREE.AmbientLight(0xffffff, 0.4);
        this.scene.add(ambient);

        const directional = new THREE.DirectionalLight(0xffffff, 0.8);
        directional.position.set(500, 1000, 500);
        this.scene.add(directional);

        const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.3);
        hemi.position.set(0, 1000, 0);
        this.scene.add(hemi);
    }

    _loadMesh() {
        if (!this.meshPath) {
            console.error('ViewMesh: 未配置STL路径');
            this._updateStats(0, '未配置STL路径');
            return;
        }

        const loader = new THREE.STLLoader();
        loader.load(
            this.meshPath,
            (geometry) => {
                const material = new THREE.MeshPhongMaterial({
                    color: this.meshColor,
                    transparent: true,
                    opacity: this.meshOpacity,
                    side: THREE.DoubleSide
                });

                this.meshObject = new THREE.Mesh(geometry, material);
                this.meshObject.castShadow = true;
                this.meshObject.receiveShadow = true;
                this.scene.add(this.meshObject);

                geometry.computeBoundingBox();
                this.meshBoundingBox = geometry.boundingBox;

                this._focusCameraOnMesh();
                this.refreshCorrespondenceMarkers();

                console.log(`ViewMesh: 成功加载STL (${this.meshPath})`);
            },
            undefined,
            (error) => {
                console.error('ViewMesh: 加载STL失败', error);
                this._updateStats(0, 'Mesh加载失败');
            }
        );
    }

    _focusCameraOnMesh() {
        if (!this.meshBoundingBox || !this.controls) return;

        const center = new THREE.Vector3();
        this.meshBoundingBox.getCenter(center);

        const size = new THREE.Vector3();
        this.meshBoundingBox.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z);

        const distance = maxDim * 1.5;
        const direction = new THREE.Vector3(0.5, 0.7, 1).normalize();
        const newPosition = center.clone().add(direction.multiplyScalar(distance));

        this.camera.position.copy(newPosition);
        this.controls.target.copy(center);
        this.controls.update();
    }

    _onClick(event) {
        if (!this.meshVisible || !this.meshObject) return;

        const rect = this.renderer.domElement.getBoundingClientRect();
        const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        const y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

        this.mouse.set(x, y);
        this.raycaster.setFromCamera(this.mouse, this.camera);

        const intersects = this.raycaster.intersectObject(this.meshObject, true);
        if (!intersects || intersects.length === 0) {
            return;
        }

        const hit = intersects[0];
        if (!hit.point) {
            return;
        }

        const vertexIndex = this._getVertexIndex(hit);
        this._highlightHitPoint(hit.point);

        if (!this.prosthesisManager) {
            console.warn('ViewMesh: ProsthesisManager 未初始化');
            return;
        }

        // 将世界坐标的交点转换到mesh本地坐标
        const localPoint = this.meshObject.worldToLocal(hit.point.clone());
        const success = this.prosthesisManager.addCorrespondence(localPoint.toArray(), vertexIndex);
        if (success) {
            this.refreshCorrespondenceMarkers();
        }
    }

    _getVertexIndex(intersection) {
        const faceIndex = intersection.faceIndex;
        if (faceIndex === undefined || faceIndex === null || faceIndex < 0) {
            return -1;
        }

        const geometry = intersection.object.geometry;
        if (!geometry) return -1;

        if (geometry.index) {
            const idxArray = geometry.index.array;
            const base = faceIndex * 3;
            return idxArray[base] ?? -1;
        } else if (geometry.attributes && geometry.attributes.position) {
            return faceIndex * 3;
        }

        return -1;
    }

    _highlightHitPoint(point) {
        if (!point) return;

        if (this.lastHitMarker) {
            this.scene.remove(this.lastHitMarker);
            this.lastHitMarker.geometry.dispose();
            this.lastHitMarker.material.dispose();
        }

        const geometry = new THREE.SphereGeometry(12, 16, 16);
        const material = new THREE.MeshBasicMaterial({
            color: 0xffff00
        });

        this.lastHitMarker = new THREE.Mesh(geometry, material);
        this.lastHitMarker.position.copy(point);
        this.scene.add(this.lastHitMarker);

        setTimeout(() => {
            if (this.lastHitMarker) {
                this.scene.remove(this.lastHitMarker);
                this.lastHitMarker.geometry.dispose();
                this.lastHitMarker.material.dispose();
                this.lastHitMarker = null;
            }
        }, 2000);
    }

    _getContainerSize() {
        if (!this.container) {
            return { width: 400, height: 400 };
        }
        const width = Math.max(this.container.clientWidth, 200);
        const height = Math.max(this.container.clientHeight, 200);
        return { width, height };
    }

    _updateStats(count, message = null) {
        const statsElement = document.getElementById('stats-mesh');
        if (!statsElement) return;

        if (message) {
            statsElement.textContent = message;
        } else {
            statsElement.textContent = `对应点: ${count}`;
        }
    }

    _clearCorrespondenceResources() {
        this.correspondenceMarkers.forEach(marker => {
            this.scene.remove(marker);
            marker.geometry.dispose();
            marker.material.dispose();
        });
        this.correspondenceMarkers = [];
    }

    _colorStringToHex(colorString, fallback) {
        if (typeof colorString !== 'string') {
            return fallback;
        }
        const normalized = colorString.trim().replace('#', '');
        const parsed = parseInt(normalized, 16);
        return Number.isNaN(parsed) ? fallback : parsed;
    }

    _resolveMeshPath() {
        if (typeof DATA_PATHS !== 'undefined' && DATA_PATHS.STL_MESH) {
            return DATA_PATHS.STL_MESH;
        }
        return 'assets/mesh/xiborgnu.STL';
    }
}

// 全局实例
let _viewMeshInstance = null;

function getViewMesh() {
    if (_viewMeshInstance === null) {
        _viewMeshInstance = new ViewMesh();
    }
    return _viewMeshInstance;
}

function initializeViewMesh() {
    const viewMesh = getViewMesh();
    return viewMesh.initialize();
}
