/**
 * view_2d.js - 2D视图模块
 *
 * 功能：
 * - 渲染cam19相机的2D marker投影
 * - Canvas 2D绘图
 * - Marker点云显示
 * - 鼠标交互（后续实现）
 */

class View2D {
    /**
     * 初始化2D视图
     * @param {string} canvasId - Canvas元素ID
     */
    constructor(canvasId = 'canvas-2d') {
        this.canvasId = canvasId;
        this.canvas = null;
        this.ctx = null;

        // 当前数据
        this.currentMarkers2D = null;
        this.currentFrame = 0;
        this.currentFrameImage = null;  // 当前帧的视频图像
        this.pendingFrameLoad = null;   // 待加载的帧（用于节流）
        this.loadingFrame = false;       // 是否正在加载帧

        // 交互相关
        this.hoveredMarkerIndex = -1;
        this.jointManager = null;  // 引用joint manager
        this.clickRadius = 15;     // 点击检测半径（像素）
        this.selectionTool = 'click';  // 'click' 或 'rectangle'

        // 矩形选择相关
        this.isDrawingRectangle = false;
        this.rectangleStartX = 0;
        this.rectangleStartY = 0;
        this.rectangleEndX = 0;
        this.rectangleEndY = 0;
        this.justFinishedRectangle = false;  // 防止mouseup后立即触发click

        // 相机图像尺寸（cam19）
        this.imageWidth = 1920;
        this.imageHeight = 1080;

        // Canvas显示尺寸
        this.canvasWidth = 0;
        this.canvasHeight = 0;

        // 缩放和平移
        this.scale = 1.0;          // 缩放比例
        this.zoom = 1.0;           // 用户缩放倍率（1.0 = 100%）
        this.offsetX = 0;          // 平移偏移X
        this.offsetY = 0;          // 平移偏移Y
        this.isPanning = false;    // 是否正在平移
        this.panStartX = 0;
        this.panStartY = 0;
        this.minZoom = 0.5;        // 最小缩放50%
        this.maxZoom = 5.0;        // 最大缩放500%

        // 显示选项
        this.showMarkers = true;
        this.showSkeleton = true;
        this.markerRadius = 3;
        this.markerColor = (typeof UNLABELED_MARKER_COLOR !== 'undefined') ? UNLABELED_MARKER_COLOR : '#1e90ff';
        this.markerLineWidth = 2;

        // 相机参数与假肢覆盖
        this.cameraK = null;
        this.cameraDist = null;
        this.cameraR = null;
        this.cameraT = null;
        this.prosthesisOverlayPoints = null;

        console.log('View2D: 构造函数完成');
    }

    /**
     * 绘制Joint中心点
     */
    drawJointCenters() {
        if (!this.jointManager) return;

        const joints = typeof getAllJoints === 'function' ? getAllJoints() : [];
        if (!joints || joints.length === 0) return;

        const radius = (typeof JOINT_CENTER_RADIUS !== 'undefined') ? JOINT_CENTER_RADIUS : 5;
        const color = (typeof JOINT_CENTER_COLOR !== 'undefined') ? JOINT_CENTER_COLOR : '#00FF00';

        this.ctx.fillStyle = color;
        this.ctx.globalAlpha = 0.9;

        joints.forEach(joint => {
            const center = this.jointManager.getJointCenter2D(joint.id);
            if (!center) return;

            const x = center[0] * this.scale;
            const y = center[1] * this.scale;

            if (x < 0 || x > this.canvasWidth || y < 0 || y > this.canvasHeight) {
                return;
            }

            this.ctx.beginPath();
            this.ctx.arc(x, y, radius, 0, 2 * Math.PI);
            this.ctx.fill();
        });

        this.ctx.globalAlpha = 1.0;
    }

    setCameraParameters(K, dist, rvec, tvec) {
        console.log('View2D: 设置摄像机参数 (原始值):', { K, dist, rvec, tvec });

        // 深拷贝K矩阵，避免修改原始数据
        let cameraK = K ? JSON.parse(JSON.stringify(K)) : null;

        // 应用cam19特有的negative fx修正
        // 这与后端Python代码中的修正一致：K[0, 0] = -K[0, 0]
        if (cameraK && cameraK[0] && typeof cameraK[0][0] === 'number') {
            console.log('View2D: 应用cam19的negative fx修正', {
                beforeFx: cameraK[0][0],
                afterFx: -cameraK[0][0]
            });
            cameraK[0][0] = -cameraK[0][0];
        }

        this.cameraK = cameraK;
        this.cameraDist = dist || null;

        // 保存后端的原始外参（用于对比诊断）
        this.backendRvec = rvec;
        this.backendTvec = tvec;

        const rvecFlat = rvec ? this._flattenVector(rvec) : null;
        const tvecFlat = tvec ? this._flattenVector(tvec) : null;
        console.log('View2D: rvec扁平化:', rvecFlat);
        console.log('View2D: tvec扁平化:', tvecFlat);

        this.cameraR = rvecFlat ? this._rodriguesToMatrix(rvecFlat) : null;
        this.cameraT = tvecFlat ? tvecFlat : null;

        console.log('View2D: 摄像机参数设置完成:', {
            hasCameraK: !!this.cameraK,
            hasCameraR: !!this.cameraR,
            hasCameraT: !!this.cameraT,
            cameraK: this.cameraK,
            cameraR: this.cameraR,
            cameraT: this.cameraT
        });
    }

    updateProsthesisOverlay(data) {
        this.prosthesisOverlayPoints = data || null;
        this.render();
    }

    clearProsthesisOverlay() {
        this.prosthesisOverlayPoints = null;
        this.render();
    }

    drawProsthesisOverlay() {
        if (!this.prosthesisOverlayPoints) {
            return;
        }

        // 检查必要参数
        if (!this.cameraK || !this.cameraR || !this.cameraT || !this.ctx) {
            console.warn('View2D: 假肢绘制失败 - 缺少摄像机参数或canvas:', {
                hasK: !!this.cameraK,
                hasR: !!this.cameraR,
                hasT: !!this.cameraT,
                hasCtx: !!this.ctx
            });
            return;
        }

        // 支持两种格式：旧格式（Float32Array 点数组）和新格式（{positions, triangles}）
        const data = this.prosthesisOverlayPoints;
        const isTriangleFormat = data && typeof data === 'object' && data.positions && data.triangles;

        if (isTriangleFormat) {
            // 新格式：绘制三角形网格
            console.log(`View2D: 绘制三角形网格 (${data.triangles.length / 3}个三角形)`);
            this._drawProsthesisTriangles(data);
        } else {
            // 旧格式：仅绘制点（向后兼容）
            console.log(`View2D: 绘制点云 (${data.length / 3}个点)`);
            this._drawProsthesisPoints(data);
        }
    }

    /**
     * 投影世界坐标的点（与markers投影方式相同）
     *
     * 坐标系转换管道（与后端cv2.projectPoints一致）：
     * world → [R, T] → camera → [K, dist] → pixel
     *
     * @param {Array} point - [x, y, z] in world frame
     * @returns {Array} [u, v] in image frame, or null if behind camera
     */
    _projectPointFromWorldFrame(point) {
        if (!this.cameraR || !this.cameraT || !this.cameraK) {
            return null;
        }

        const [x, y, z] = point;

        // Step 1: 应用外参R/T从世界坐标转到相机坐标
        // p_camera = R @ p_world + T
        const x_cam = this.cameraR[0][0] * x + this.cameraR[0][1] * y + this.cameraR[0][2] * z + this.cameraT[0];
        const y_cam = this.cameraR[1][0] * x + this.cameraR[1][1] * y + this.cameraR[1][2] * z + this.cameraT[1];
        const z_cam = this.cameraR[2][0] * x + this.cameraR[2][1] * y + this.cameraR[2][2] * z + this.cameraT[2];

        // 深度检查：Z必须为正（点在相机前方）
        if (z_cam <= 1e-3) {
            return null;  // 点在相机后面或太近，无法投影
        }

        // Step 2: 归一化坐标
        let xn = x_cam / z_cam;
        let yn = y_cam / z_cam;

        // Step 3: 应用畸变（径向和切向）
        if (this.cameraDist && this.cameraDist.length >= 4) {
            const k1 = this.cameraDist[0] || 0;
            const k2 = this.cameraDist[1] || 0;
            const p1 = this.cameraDist[2] || 0;
            const p2 = this.cameraDist[3] || 0;
            const k3 = this.cameraDist[4] || 0;

            const r2 = xn * xn + yn * yn;
            const radial = 1 + k1 * r2 + k2 * r2 * r2 + k3 * r2 * r2 * r2;
            const xDist = xn * radial + 2 * p1 * xn * yn + p2 * (r2 + 2 * xn * xn);
            const yDist = yn * radial + p1 * (r2 + 2 * yn * yn) + 2 * p2 * xn * yn;

            xn = xDist;
            yn = yDist;
        }

        // Step 4: 应用内参矩阵K投影到像素坐标
        const fx = this.cameraK[0][0];
        const fy = this.cameraK[1][1];
        const cx = this.cameraK[0][2];
        const cy = this.cameraK[1][2];

        const u = fx * xn + cx;
        const v = fy * yn + cy;

        return [u, v];
    }

    /**
     * 投影相机坐标系中的点（仅使用内参K）
     * 备用方法，用于已经在相机坐标系中的点
     *
     * @param {Array} point - [x, y, z] in camera frame
     * @returns {Array} [u, v] in image frame, or null if behind camera
     */
    _projectPointFromCameraFrame(point) {
        const [x, y, z] = point;

        // 深度检查：Z必须为正（点在相机前方）
        if (z <= 1e-3) {
            return null;
        }

        // 归一化坐标
        let xn = x / z;
        let yn = y / z;

        // 应用畸变
        if (this.cameraDist && this.cameraDist.length >= 4) {
            const k1 = this.cameraDist[0] || 0;
            const k2 = this.cameraDist[1] || 0;
            const p1 = this.cameraDist[2] || 0;
            const p2 = this.cameraDist[3] || 0;
            const k3 = this.cameraDist[4] || 0;

            const r2 = xn * xn + yn * yn;
            const radial = 1 + k1 * r2 + k2 * r2 * r2 + k3 * r2 * r2 * r2;
            const xDist = xn * radial + 2 * p1 * xn * yn + p2 * (r2 + 2 * xn * xn);
            const yDist = yn * radial + p1 * (r2 + 2 * yn * yn) + 2 * p2 * xn * yn;

            xn = xDist;
            yn = yDist;
        }

        // 应用内参矩阵K
        if (!this.cameraK) return null;

        const fx = this.cameraK[0][0];
        const fy = this.cameraK[1][1];
        const cx = this.cameraK[0][2];
        const cy = this.cameraK[1][2];

        const u = fx * xn + cx;
        const v = fy * yn + cy;

        return [u, v];
    }

    /**
     * 绘制假肢三角形网格（平滑表面）
     */
    _drawProsthesisTriangles(data) {
        if (!data.positions || !data.triangles || !this.ctx) {
            console.warn('View2D._drawProsthesisTriangles: 缺少数据', {
                hasPositions: !!data.positions,
                hasTriangles: !!data.triangles,
                hasCtx: !!this.ctx
            });
            return;
        }

        const positions = data.positions;
        const triangles = data.triangles;

        console.log(`View2D: 开始绘制三角形，共${triangles.length / 3}个三角形，${positions.length / 3}个顶点`);

        // 诊断：检查输入顶点范围和Z值分布
        let posMin = [Infinity, Infinity, Infinity], posMax = [-Infinity, -Infinity, -Infinity];
        let negativeZCount = 0, tinyZCount = 0;
        const allZ = [];

        const Z_THRESHOLD_DIAGNOSTIC = 1e-3;  // 诊断用阈值，与投影一致
        for (let i = 0; i < positions.length; i += 3) {
            const z = positions[i + 2];
            allZ.push(z);
            if (z < 0) negativeZCount++;
            if (z >= 0 && z <= Z_THRESHOLD_DIAGNOSTIC) tinyZCount++;

            for (let j = 0; j < 3; j++) {
                posMin[j] = Math.min(posMin[j], positions[i + j]);
                posMax[j] = Math.max(posMax[j], positions[i + j]);
            }
        }

        allZ.sort((a, b) => a - b);
        console.log('View2D: 输入顶点范围:', { posMin, posMax });
        console.log('View2D: Z值诊断:', {
            negativeZCount: negativeZCount,
            tinyZCount: tinyZCount,
            minZ: allZ[0],
            maxZ: allZ[allZ.length - 1],
            medianZ: allZ[Math.floor(allZ.length / 2)]
        });

        // 预先计算所有顶点的2D投影
        const projected = [];
        let validProjections = 0;
        let rejectedByDepth = 0;
        let projMin = [Infinity, Infinity], projMax = [-Infinity, -Infinity];

        for (let i = 0; i < positions.length; i += 3) {
            const point = [positions[i], positions[i + 1], positions[i + 2]];

            // 使用世界坐标投影方法（与markers投影方式一致）
            // 假肢顶点经过PnP变换后在世界坐标系中
            const proj = this._projectPointFromWorldFrame(point);
            if (proj) {
                // 从像素坐标转换到canvas坐标（与drawMarkers()相同的逻辑）
                const canvasX = proj[0] * this.scale;
                const canvasY = proj[1] * this.scale;
                projected.push({
                    x: canvasX,
                    y: canvasY,
                    valid: true
                });
                projMin[0] = Math.min(projMin[0], canvasX);
                projMin[1] = Math.min(projMin[1], canvasY);
                projMax[0] = Math.max(projMax[0], canvasX);
                projMax[1] = Math.max(projMax[1], canvasY);
                validProjections++;
            } else {
                projected.push({ valid: false });
                rejectedByDepth++;
            }
        }

        console.log(`View2D: 成功投影了${validProjections}/${positions.length / 3}个顶点 (相机空间Z值无效被拒绝: ${rejectedByDepth})`);
        console.log('View2D: 投影像素范围:', { projMin, projMax, canvasSize: [this.canvasWidth, this.canvasHeight] });

        // 设置三角形的填充和边框样式
        const fillColor = '#ffaa00';
        const strokeColor = '#ff8800';
        this.ctx.fillStyle = fillColor;
        this.ctx.strokeStyle = strokeColor;
        this.ctx.globalAlpha = 0.5;  // 半透明填充
        this.ctx.lineWidth = 0.5;

        let drawnTriangles = 0;
        // 绘制三角形
        for (let i = 0; i < triangles.length; i += 3) {
            const v0Idx = triangles[i];
            const v1Idx = triangles[i + 1];
            const v2Idx = triangles[i + 2];

            // 越界检查
            if (v0Idx >= projected.length || v1Idx >= projected.length || v2Idx >= projected.length) {
                console.warn(`View2D: 三角形${i/3}的索引越界: ${v0Idx}, ${v1Idx}, ${v2Idx} (最大${projected.length-1})`);
                continue;
            }

            const p0 = projected[v0Idx];
            const p1 = projected[v1Idx];
            const p2 = projected[v2Idx];

            // 检查三个顶点是否都投影成功
            if (!p0.valid || !p1.valid || !p2.valid) {
                continue;
            }

            // 注意：这里不再进行canvas范围检查，因为一些边界顶点可能会被剪裁
            // Canvas会自动剪裁超出边界的内容

            // 绘制填充的三角形
            this.ctx.beginPath();
            this.ctx.moveTo(p0.x, p0.y);
            this.ctx.lineTo(p1.x, p1.y);
            this.ctx.lineTo(p2.x, p2.y);
            this.ctx.closePath();
            this.ctx.fill();
            this.ctx.stroke();
            drawnTriangles++;
        }

        console.log(`View2D: 成功绘制了${drawnTriangles}个三角形`);
        this.ctx.globalAlpha = 1.0;
    }

    /**
     * 绘制假肢点云（向后兼容旧格式）
     */
    _drawProsthesisPoints(pointsArray) {
        const color = '#ffaa00';
        this.ctx.fillStyle = color;
        this.ctx.globalAlpha = 0.6;

        for (let i = 0; i < pointsArray.length; i += 3) {
            const point = [
                pointsArray[i],
                pointsArray[i + 1],
                pointsArray[i + 2]
            ];
            const projected = this._projectPoint(point);
            if (!projected) continue;

            const x = projected[0] * this.scale;
            const y = projected[1] * this.scale;

            if (x < 0 || x > this.canvasWidth || y < 0 || y > this.canvasHeight) {
                continue;
            }

            this.ctx.fillRect(x - 1, y - 1, 2, 2);
        }

        this.ctx.globalAlpha = 1.0;
    }

    _projectPoint(point) {
        const [x, y, z] = point;

        // 诊断日志（仅在第一次失败时打印）
        if ((!this.cameraR || !this.cameraT || !this.cameraK) && !window._projectionDiagnosisPrinted) {
            window._projectionDiagnosisPrinted = true;
            console.warn('View2D._projectPoint: 摄像机参数未设置', {
                hasCameraK: !!this.cameraK,
                hasCameraR: !!this.cameraR,
                hasCameraT: !!this.cameraT,
                cameraK: this.cameraK,
                cameraR: this.cameraR,
                cameraT: this.cameraT
            });
        }

        if (!this.cameraR || !this.cameraT || !this.cameraK) return null;

        const X = this.cameraR[0][0] * x + this.cameraR[0][1] * y + this.cameraR[0][2] * z + this.cameraT[0];
        const Y = this.cameraR[1][0] * x + this.cameraR[1][1] * y + this.cameraR[1][2] * z + this.cameraT[1];
        const Z = this.cameraR[2][0] * x + this.cameraR[2][1] * y + this.cameraR[2][2] * z + this.cameraT[2];

        // 诊断：检查Z值（深度）
        if (!window._projectionZCheckPrinted && Z <= 1e-3) {
            window._projectionZCheckPrinted = true;
            console.warn('View2D._projectPoint: Z值太小（顶点在相机后面或太近）', {
                point: [x, y, z],
                Z: Z,
                threshold: 1e-3,
                cameraR_row2: this.cameraR ? this.cameraR[2] : null,
                cameraT_z: this.cameraT ? this.cameraT[2] : null
            });
        }

        if (Z <= 1e-3) return null;

        let xn = X / Z;
        let yn = Y / Z;

        if (this.cameraDist && this.cameraDist.length >= 4) {
            const k1 = this.cameraDist[0] || 0;
            const k2 = this.cameraDist[1] || 0;
            const p1 = this.cameraDist[2] || 0;
            const p2 = this.cameraDist[3] || 0;
            const k3 = this.cameraDist[4] || 0;
            const r2 = xn * xn + yn * yn;
            const radial = 1 + k1 * r2 + k2 * r2 * r2 + k3 * r2 * r2 * r2;
            const xDist = xn * radial + 2 * p1 * xn * yn + p2 * (r2 + 2 * xn * xn);
            const yDist = yn * radial + p1 * (r2 + 2 * yn * yn) + 2 * p2 * xn * yn;
            xn = xDist;
            yn = yDist;
        }

        const fx = this.cameraK[0][0];
        const fy = this.cameraK[1][1];
        const cx = this.cameraK[0][2];
        const cy = this.cameraK[1][2];

        const u = fx * xn + cx;
        const v = fy * yn + cy;
        return [u, v];
    }

    _rodriguesToMatrix(rvec) {
        const rx = rvec[0];
        const ry = rvec[1];
        const rz = rvec[2];
        const theta = Math.sqrt(rx * rx + ry * ry + rz * rz);

        if (theta < 1e-8) {
            return [
                [1, 0, 0],
                [0, 1, 0],
                [0, 0, 1]
            ];
        }

        const kx = rx / theta;
        const ky = ry / theta;
        const kz = rz / theta;

        const c = Math.cos(theta);
        const s = Math.sin(theta);
        const v = 1 - c;

        return [
            [kx * kx * v + c, kx * ky * v - kz * s, kx * kz * v + ky * s],
            [ky * kx * v + kz * s, ky * ky * v + c, ky * kz * v - kx * s],
            [kz * kx * v - ky * s, kz * ky * v + kx * s, kz * kz * v + c]
        ];
    }

    _flattenVector(vec) {
        if (!Array.isArray(vec)) return null;
        if (vec.length === 3 && typeof vec[0] === 'number') {
            return vec;
        }
        const flat = [];
        const stack = [...vec];
        while (stack.length && flat.length < 3) {
            const value = stack.shift();
            if (Array.isArray(value)) {
                stack.unshift(...value);
            } else if (typeof value === 'number') {
                flat.push(value);
            }
        }
        return flat.length === 3 ? flat : null;
    }

    /**
     * 初始化Canvas
     */
    initialize() {
        console.log('View2D: 开始初始化...');

        this.canvas = document.getElementById(this.canvasId);
        if (!this.canvas) {
            console.error(`View2D: 未找到canvas #${this.canvasId}`);
            return false;
        }

        this.ctx = this.canvas.getContext('2d');
        if (!this.ctx) {
            console.error('View2D: 无法获取2D context');
            return false;
        }

        // 设置canvas尺寸
        this.updateCanvasSize();

        // 设置窗口resize处理
        window.addEventListener('resize', () => this.updateCanvasSize());

        // 设置鼠标交互事件
        this._setupMouseEvents();

        // 绘制初始状态
        this.clear();

        console.log('View2D: 初始化完成');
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
     * 设置鼠标交互事件
     */
    _setupMouseEvents() {
        // 鼠标移动事件 - 用于hover高亮和矩形绘制
        this.canvas.addEventListener('mousemove', (event) => {
            this._onMouseMove(event);
        }, false);

        // 鼠标点击事件 - 用于选择marker（点击模式）
        this.canvas.addEventListener('click', (event) => {
            this._onMouseClick(event);
        }, false);

        // 鼠标按下事件 - 用于矩形选择和平移
        this.canvas.addEventListener('mousedown', (event) => {
            this._onMouseDown(event);
        }, false);

        // 鼠标释放事件 - 用于矩形选择和平移
        this.canvas.addEventListener('mouseup', (event) => {
            this._onMouseUp(event);
        }, false);

        // 鼠标滚轮事件 - 用于缩放
        this.canvas.addEventListener('wheel', (event) => {
            this._onWheel(event);
        }, {passive: false});  // passive:false允许preventDefault

        console.log('View2D: 鼠标交互事件已设置');
    }

    /**
     * 设置选择工具
     */
    setSelectionTool(toolType) {
        this.selectionTool = toolType;
        console.log(`View2D: 选择工具切换到 ${toolType}`);
    }

    /**
     * 鼠标移动处理 - hover高亮和矩形绘制
     */
    _onMouseMove(event) {
        if (!this.currentMarkers2D) return;

        // 获取屏幕坐标（canvas像素坐标）
        const rect = this.canvas.getBoundingClientRect();
        const screenX = event.clientX - rect.left;
        const screenY = event.clientY - rect.top;

        // 如果正在绘制矩形（矩形选择模式）- 使用屏幕坐标
        if (this.isDrawingRectangle && this.selectionTool === 'rectangle') {
            this.rectangleEndX = screenX;
            this.rectangleEndY = screenY;
            this.render();  // 重新渲染以显示矩形
            return;
        }

        // 点击模式下的hover高亮 - 需要转换到内容坐标
        if (this.selectionTool === 'click') {
            // 转换到内容坐标（考虑缩放和平移）
            const contentX = (screenX - this.offsetX) / this.zoom;
            const contentY = (screenY - this.offsetY) / this.zoom;

            // 查找最近的marker
            const previousHovered = this.hoveredMarkerIndex;
            this.hoveredMarkerIndex = this._findNearestMarker(contentX, contentY);

            // 如果hover变化，重新渲染
            if (previousHovered !== this.hoveredMarkerIndex) {
                this.render();
            }
        }
    }

    /**
     * 鼠标按下处理 - 开始矩形选择
     */
    _onMouseDown(event) {
        if (this.selectionTool !== 'rectangle') return;
        if (!this.currentMarkers2D) return;

        // 获取屏幕坐标（矩形选择框在屏幕空间绘制）
        const rect = this.canvas.getBoundingClientRect();
        const screenX = event.clientX - rect.left;
        const screenY = event.clientY - rect.top;

        this.isDrawingRectangle = true;
        this.rectangleStartX = screenX;
        this.rectangleStartY = screenY;
        this.rectangleEndX = screenX;
        this.rectangleEndY = screenY;

        console.log('View2D: 开始矩形选择');
    }

    /**
     * 鼠标释放处理 - 完成矩形选择
     */
    _onMouseUp(event) {
        if (this.selectionTool !== 'rectangle') return;
        if (!this.isDrawingRectangle) return;
        if (!this.currentMarkers2D || !this.jointManager) return;

        this.isDrawingRectangle = false;

        // 矩形边界在屏幕坐标系
        const screenMinX = Math.min(this.rectangleStartX, this.rectangleEndX);
        const screenMaxX = Math.max(this.rectangleStartX, this.rectangleEndX);
        const screenMinY = Math.min(this.rectangleStartY, this.rectangleEndY);
        const screenMaxY = Math.max(this.rectangleStartY, this.rectangleEndY);

        // 转换到内容坐标系
        const contentMinX = (screenMinX - this.offsetX) / this.zoom;
        const contentMaxX = (screenMaxX - this.offsetX) / this.zoom;
        const contentMinY = (screenMinY - this.offsetY) / this.zoom;
        const contentMaxY = (screenMaxY - this.offsetY) / this.zoom;

        // 查找矩形内的markers（markers在内容坐标系）
        const selectedMarkers = [];
        for (let i = 0; i < this.currentMarkers2D.length; i++) {
            const marker = this.currentMarkers2D[i];
            if (marker !== null) {
                const [u, v] = marker;
                // 转换到内容坐标（应用base scale）
                const x = u * this.scale;
                const y = v * this.scale;

                if (x >= contentMinX && x <= contentMaxX && y >= contentMinY && y <= contentMaxY) {
                    selectedMarkers.push(i);
                }
            }
        }

        if (selectedMarkers.length > 0) {
            console.log(`View2D: 矩形选中了 ${selectedMarkers.length} 个markers: ${selectedMarkers.join(', ')}`);

            // 根据是否按住Ctrl键决定是多选还是单选
            if (!event.ctrlKey && !event.metaKey) {
                this.jointManager.clearSelection();
            }

            // 添加所有选中的markers
            selectedMarkers.forEach(markerIndex => {
                this.jointManager.selectMarker(markerIndex);
            });

            // 重新渲染
            this.render();

            // 通知joint UI更新
            if (window.getJointUI) {
                const jointUI = window.getJointUI();
                if (jointUI) {
                    jointUI.updateAllJointsDisplay();
                }
            }

            // 通知3D视图更新
            if (window.getView3D) {
                const view3D = window.getView3D();
                if (view3D && view3D._updateMarkerHighlights) {
                    view3D._updateMarkerHighlights();
                }
            }
        } else {
            // 如果矩形内没有markers，重新渲染以清除矩形
            this.render();
        }

        // 设置标志防止立即触发click事件
        this.justFinishedRectangle = true;
        // 50ms后清除标志
        setTimeout(() => {
            this.justFinishedRectangle = false;
        }, 50);
    }

    /**
     * 鼠标点击处理 - 选择marker
     */
    _onMouseClick(event) {
        if (!this.currentMarkers2D || !this.jointManager) return;

        // 如果刚完成矩形选择，忽略这次click事件（防止mouseup后立即触发click清空选择）
        if (this.justFinishedRectangle) {
            this.justFinishedRectangle = false;
            return;
        }

        // 仅在点击模式下处理
        if (this.selectionTool !== 'click') return;

        // 获取屏幕坐标
        const rect = this.canvas.getBoundingClientRect();
        const screenX = event.clientX - rect.left;
        const screenY = event.clientY - rect.top;

        // 转换到内容坐标
        const contentX = (screenX - this.offsetX) / this.zoom;
        const contentY = (screenY - this.offsetY) / this.zoom;

        // 查找点击的marker
        const markerIndex = this._findNearestMarker(contentX, contentY);

        if (markerIndex !== -1) {
            console.log(`View2D: 点击了 marker ${markerIndex}`);

            // 调用joint manager选择/取消选择marker
            if (this.jointManager.isMarkerSelected(markerIndex)) {
                this.jointManager.deselectMarker(markerIndex);
                console.log(`View2D: 取消选择 marker ${markerIndex}`);
            } else {
                // 检查Ctrl键是否按下（多选）
                if (event.ctrlKey || event.metaKey) {
                    this.jointManager.selectMarker(markerIndex);
                    console.log(`View2D: 多选 marker ${markerIndex}`);
                } else {
                    // 单选：清空之前的选择
                    this.jointManager.clearSelection();
                    this.jointManager.selectMarker(markerIndex);
                    console.log(`View2D: 单选 marker ${markerIndex}`);
                }
            }

            // 重新渲染
            this.render();

            // 通知joint UI更新
            if (window.getJointUI) {
                const jointUI = window.getJointUI();
                if (jointUI) {
                    jointUI.updateAllJointsDisplay();
                }
            }

            // 通知3D视图更新
            if (window.getView3D) {
                const view3D = window.getView3D();
                if (view3D && view3D._updateMarkerHighlights) {
                    view3D._updateMarkerHighlights();
                }
            }
        } else {
            // 点击空白处，清空选择
            if (!event.ctrlKey && !event.metaKey) {
                this.jointManager.clearSelection();
                this.render();

                if (window.getJointUI) {
                    const jointUI = window.getJointUI();
                    if (jointUI) {
                        jointUI.updateAllJointsDisplay();
                    }
                }

                if (window.getView3D) {
                    const view3D = window.getView3D();
                    if (view3D && view3D._updateMarkerHighlights) {
                        view3D._updateMarkerHighlights();
                    }
                }
            }
        }
    }

    /**
     * 查找内容坐标最近的marker
     * @param {number} contentX - 内容坐标X（已考虑zoom和offset的变换后坐标）
     * @param {number} contentY - 内容坐标Y（已考虑zoom和offset的变换后坐标）
     * @returns {number} Marker索引，未找到返回-1
     */
    _findNearestMarker(contentX, contentY) {
        if (!this.currentMarkers2D) return -1;

        let nearestIndex = -1;
        // 点击半径需要根据zoom调整（zoom越大，半径在内容空间应该越小）
        let nearestDist = this.clickRadius / this.zoom;

        for (let i = 0; i < this.currentMarkers2D.length; i++) {
            const marker = this.currentMarkers2D[i];
            if (marker !== null && Array.isArray(marker) && marker.length === 2) {
                const [u, v] = marker;

                // 转换到内容坐标（应用base scale）
                const x = u * this.scale;
                const y = v * this.scale;

                // 计算距离
                const dx = contentX - x;
                const dy = contentY - y;
                const dist = Math.sqrt(dx * dx + dy * dy);

                // 检查是否在点击半径内，且比当前最近的更近
                if (dist < nearestDist) {
                    nearestDist = dist;
                    nearestIndex = i;
                }
            }
        }

        return nearestIndex;
    }

    /**
     * 鼠标滚轮处理 - 缩放
     */
    _onWheel(event) {
        event.preventDefault();  // 阻止页面滚动

        // 计算缩放因子
        const zoomFactor = event.deltaY > 0 ? 0.9 : 1.1;  // 向下滚缩小，向上滚放大
        const newZoom = this.zoom * zoomFactor;

        // 限制缩放范围
        if (newZoom < this.minZoom || newZoom > this.maxZoom) {
            return;
        }

        // 获取鼠标在canvas中的位置
        const rect = this.canvas.getBoundingClientRect();
        const mouseX = event.clientX - rect.left;
        const mouseY = event.clientY - rect.top;

        // 以鼠标位置为中心进行缩放
        // 计算鼠标相对于内容的位置
        const contentMouseX = (mouseX - this.offsetX) / this.zoom;
        const contentMouseY = (mouseY - this.offsetY) / this.zoom;

        // 更新缩放
        this.zoom = newZoom;

        // 调整偏移以保持鼠标位置不变
        this.offsetX = mouseX - contentMouseX * this.zoom;
        this.offsetY = mouseY - contentMouseY * this.zoom;

        // 重新渲染
        this.render();

        console.log(`View2D: Zoom = ${(this.zoom * 100).toFixed(0)}%`);
    }

    /**
     * 更新Canvas尺寸（保持16:9纵横比）
     */
    updateCanvasSize() {
        if (!this.canvas) return;

        // 获取父容器尺寸
        const container = this.canvas.parentElement;
        const containerWidth = container.clientWidth;
        const containerHeight = container.clientHeight;

        // 计算保持16:9纵横比的最大尺寸
        const aspectRatio = this.imageWidth / this.imageHeight;
        let canvasWidth = containerWidth;
        let canvasHeight = canvasWidth / aspectRatio;

        if (canvasHeight > containerHeight) {
            canvasHeight = containerHeight;
            canvasWidth = canvasHeight * aspectRatio;
        }

        // 设置canvas显示尺寸（CSS）
        this.canvas.style.width = `${canvasWidth}px`;
        this.canvas.style.height = `${canvasHeight}px`;

        // 设置canvas内部分辨率（使用高DPI）
        const dpr = window.devicePixelRatio || 1;
        this.canvas.width = canvasWidth * dpr;
        this.canvas.height = canvasHeight * dpr;

        // 缩放context以匹配DPR
        this.ctx.scale(dpr, dpr);

        // 保存canvas显示尺寸和缩放比例
        this.canvasWidth = canvasWidth;
        this.canvasHeight = canvasHeight;
        this.scale = canvasWidth / this.imageWidth;

        console.log(`View2D: Canvas尺寸更新 - ${canvasWidth}x${canvasHeight}, scale=${this.scale.toFixed(3)}`);

        // 重新绘制
        this.render();
    }

    /**
     * 清空画布
     */
    clear() {
        if (!this.ctx) return;

        // 填充黑色背景
        this.ctx.fillStyle = '#000000';
        this.ctx.fillRect(0, 0, this.canvasWidth, this.canvasHeight);
    }

    /**
     * 更新marker数据
     * @param {Array} markers2D - 2D marker数组 [[u,v], null, ...]
     * @param {number} frameIdx - 帧索引
     */
    updateMarkers(markers2D, frameIdx) {
        if (!markers2D) {
            console.warn('View2D: markers2D为空');
            return;
        }

        this.currentMarkers2D = markers2D;
        this.currentFrame = frameIdx;

        // 加载视频帧图像
        this.loadFrameImage(frameIdx);

        // 重新渲染
        this.render();

        // 统计有效marker
        const validCount = markers2D.filter(m => m !== null).length;
        this.updateStats(validCount);

        console.log(`View2D: Frame ${frameIdx} - ${validCount} markers`);
    }

    /**
     * 加载指定帧的视频图像（带节流）
     * @param {number} frameIdx - 帧索引
     */
    async loadFrameImage(frameIdx) {
        // 如果正在加载，记录待加载的帧
        if (this.loadingFrame) {
            this.pendingFrameLoad = frameIdx;
            return;
        }

        this.loadingFrame = true;

        try {
            // 降低图像质量和分辨率以提高性能
            const quality = 50;  // JPEG质量50
            const scale = 0.5;   // 50%分辨率

            const response = await fetch(`http://localhost:8082/api/get_frame_image?frame=${frameIdx}&quality=${quality}&scale=${scale}`);
            const result = await response.json();

            if (result.status === 'ok' && result.data) {
                // 创建Image对象
                const img = new Image();
                img.onload = () => {
                    // 只有当前帧匹配时才更新
                    if (this.currentFrame === frameIdx) {
                        this.currentFrameImage = img;
                        this.render();  // 图像加载完成后重新渲染
                    }

                    // 检查是否有待加载的帧
                    this.loadingFrame = false;
                    if (this.pendingFrameLoad !== null && this.pendingFrameLoad !== frameIdx) {
                        const pendingFrame = this.pendingFrameLoad;
                        this.pendingFrameLoad = null;
                        this.loadFrameImage(pendingFrame);
                    }
                };
                img.onerror = () => {
                    console.error('View2D: 图像加载失败');
                    this.currentFrameImage = null;
                    this.loadingFrame = false;
                };
                img.src = result.data.image;
            } else {
                console.warn('View2D: 未找到视频帧');
                this.currentFrameImage = null;
                this.loadingFrame = false;
            }
        } catch (error) {
            console.error('View2D: 加载视频帧失败:', error);
            this.currentFrameImage = null;
            this.loadingFrame = false;

            // 检查待加载的帧
            if (this.pendingFrameLoad !== null) {
                const pendingFrame = this.pendingFrameLoad;
                this.pendingFrameLoad = null;
                this.loadFrameImage(pendingFrame);
            }
        }
    }

    /**
     * 渲染2D视图
     */
    render() {
        if (!this.ctx) return;

        // 1. 清空画布
        this.clear();

        // 2. 保存canvas状态并应用缩放和平移变换
        this.ctx.save();
        this.ctx.translate(this.offsetX, this.offsetY);
        this.ctx.scale(this.zoom, this.zoom);

        // 3. 绘制视频帧图像（如果有）
        if (this.currentFrameImage) {
            this.drawFrameImage();
        }

        // 4. 绘制骨架连接
        if (this.showSkeleton && this.currentMarkers2D) {
            this.drawSkeleton();
        }

        // 5. 绘制markers
        if (this.showMarkers && this.currentMarkers2D) {
            this.drawMarkers();
        }

        // 6. 绘制Joint中心点
        if (this.jointManager && this.currentMarkers2D) {
            this.drawJointCenters();
        }

        // 7. 绘制假肢投影
        this.drawProsthesisOverlay();

        // 8. 恢复canvas状态（缩放和平移变换只应用于内容，不应用于UI元素）
        this.ctx.restore();

        // 9. 绘制矩形选择框（如果正在绘制）- 在变换之外绘制，使用屏幕坐标
        if (this.isDrawingRectangle) {
            this.drawSelectionRectangle();
        }

        // 10. 绘制坐标轴信息（可选）- 在变换之外绘制
        this.drawInfo();
    }

    /**
     * 绘制视频帧图像作为背景
     */
    drawFrameImage() {
        if (!this.currentFrameImage || !this.ctx) return;

        // 绘制图像，自动缩放到canvas尺寸
        this.ctx.drawImage(
            this.currentFrameImage,
            0, 0,
            this.canvasWidth,
            this.canvasHeight
        );
    }

    /**
     * 绘制marker点
     */
    drawMarkers() {
        if (!this.currentMarkers2D) return;

        for (let i = 0; i < this.currentMarkers2D.length; i++) {
            const marker = this.currentMarkers2D[i];

            if (marker !== null && Array.isArray(marker) && marker.length === 2) {
                const [u, v] = marker;

                // 转换到canvas坐标（应用缩放）
                const x = u * this.scale;
                const y = v * this.scale;

                // 检查是否在canvas范围内
                if (x >= 0 && x <= this.canvasWidth && y >= 0 && y <= this.canvasHeight) {
                    // 确定marker样式
                    const isSelected = this.jointManager && this.jointManager.isMarkerSelected(i);
                    const isHovered = (i === this.hoveredMarkerIndex);
                    const assignedJoint = this._getMarkerAssignedJoint(i);

                    let color, radius, lineWidth;

                    if (isSelected) {
                        // 选中状态：黄色，放大
                        color = '#ffff00';
                        radius = this.markerRadius * 1.8;
                        lineWidth = this.markerLineWidth + 2;
                    } else if (assignedJoint !== null) {
                        // 已分配给joint：使用joint的颜色
                        color = getJointColor(assignedJoint);
                        radius = this.markerRadius * 1.5;
                        lineWidth = this.markerLineWidth + 1;
                    } else if (isHovered) {
                        // Hover状态：白色
                        color = '#ffffff';
                        radius = this.markerRadius * 1.5;
                        lineWidth = this.markerLineWidth + 1;
                    } else {
                        // 默认状态：未分配（蓝色）
                        color = this.markerColor;
                        radius = this.markerRadius;
                        lineWidth = this.markerLineWidth;
                    }

                    // 绘制圆圈
                    this.ctx.strokeStyle = color;
                    this.ctx.lineWidth = lineWidth;
                    this.ctx.beginPath();
                    this.ctx.arc(x, y, radius, 0, 2 * Math.PI);
                    this.ctx.stroke();

                    // 如果选中或分配，填充颜色
                    if (isSelected || assignedJoint !== null) {
                        this.ctx.fillStyle = color;
                        this.ctx.globalAlpha = 0.3;
                        this.ctx.fill();
                        this.ctx.globalAlpha = 1.0;
                    }
                }
            }
        }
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
     * 绘制骨架连接线
     */
    drawSkeleton() {
        if (!this.jointManager || !this.currentMarkers2D) return;

        const skeletonConnections = getSkeletonConnections();  // 从joints.js获取连接定义
        const skeletonColor = (typeof SKELETON_COMPLETE_COLOR !== 'undefined') ? SKELETON_COMPLETE_COLOR : '#00FF00';
        const lineWidth = (typeof SKELETON_LINE_WIDTH !== 'undefined') ? SKELETON_LINE_WIDTH : 2;

        for (const [jointId1, jointId2] of skeletonConnections) {
            const center1 = this.jointManager.getJointCenter2D(jointId1);
            const center2 = this.jointManager.getJointCenter2D(jointId2);

            if (!center1 || !center2) {
                continue;
            }

            const x1 = center1[0] * this.scale;
            const y1 = center1[1] * this.scale;
            const x2 = center2[0] * this.scale;
            const y2 = center2[1] * this.scale;

            // 检查是否在canvas范围内
            if (x1 < 0 || x1 > this.canvasWidth || y1 < 0 || y1 > this.canvasHeight ||
                x2 < 0 || x2 > this.canvasWidth || y2 < 0 || y2 > this.canvasHeight) {
                continue;
            }

            // 绘制线条
            this.ctx.strokeStyle = skeletonColor;
            this.ctx.lineWidth = lineWidth;
            this.ctx.globalAlpha = 0.9;
            this.ctx.beginPath();
            this.ctx.moveTo(x1, y1);
            this.ctx.lineTo(x2, y2);
            this.ctx.stroke();
            this.ctx.globalAlpha = 1.0;
        }
    }

    /**
     * 绘制信息文本（帧号、缩放比例等）
     */
    drawInfo() {
        if (!this.ctx) return;

        this.ctx.fillStyle = '#ffffff';
        this.ctx.font = '12px monospace';
        this.ctx.textAlign = 'left';
        this.ctx.textBaseline = 'top';

        const info = `Frame: ${this.currentFrame} | Zoom: ${(this.zoom * 100).toFixed(0)}% | Scale: ${(this.scale * 100).toFixed(1)}%`;
        this.ctx.fillText(info, 10, 10);
    }

    /**
     * 绘制矩形选择框
     */
    drawSelectionRectangle() {
        if (!this.ctx) return;

        const width = this.rectangleEndX - this.rectangleStartX;
        const height = this.rectangleEndY - this.rectangleStartY;

        // 绘制矩形边框
        this.ctx.strokeStyle = '#00ffff';  // 青色
        this.ctx.lineWidth = 2;
        this.ctx.setLineDash([5, 5]);  // 虚线
        this.ctx.strokeRect(this.rectangleStartX, this.rectangleStartY, width, height);

        // 绘制半透明填充
        this.ctx.fillStyle = 'rgba(0, 255, 255, 0.1)';
        this.ctx.fillRect(this.rectangleStartX, this.rectangleStartY, width, height);

        // 恢复实线
        this.ctx.setLineDash([]);
    }

    /**
     * 更新统计信息显示
     * @param {number} count - marker数量
     */
    updateStats(count) {
        const statsElement = document.getElementById('stats-2d');
        if (statsElement) {
            statsElement.textContent = `投影Markers: ${count}`;
        }
    }

    /**
     * 设置显示选项
     */
    setShowMarkers(show) {
        this.showMarkers = show;
        this.render();
    }

    setShowSkeleton(show) {
        this.showSkeleton = show;
        this.render();
    }

    setMarkerColor(color) {
        this.markerColor = color;
        this.render();
    }

    setMarkerRadius(radius) {
        this.markerRadius = radius;
        this.render();
    }

    /**
     * 像素坐标转图像坐标
     * @param {number} canvasX - Canvas X坐标
     * @param {number} canvasY - Canvas Y坐标
     * @returns {Array} [u, v] 图像坐标
     */
    canvasToImage(canvasX, canvasY) {
        const u = canvasX / this.scale;
        const v = canvasY / this.scale;
        return [u, v];
    }

    /**
     * 图像坐标转像素坐标
     * @param {number} u - 图像X坐标
     * @param {number} v - 图像Y坐标
     * @returns {Array} [x, y] Canvas坐标
     */
    imageToCanvas(u, v) {
        const x = u * this.scale;
        const y = v * this.scale;
        return [x, y];
    }

    /**
     * 获取鼠标位置对应的图像坐标
     * @param {MouseEvent} event - 鼠标事件
     * @returns {Array} [u, v] 图像坐标
     */
    getImageCoordinates(event) {
        const rect = this.canvas.getBoundingClientRect();
        const canvasX = event.clientX - rect.left;
        const canvasY = event.clientY - rect.top;
        return this.canvasToImage(canvasX, canvasY);
    }

    /**
     * 销毁2D视图（清理资源）
     */
    dispose() {
        // 清空canvas
        if (this.ctx) {
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        }

        // 移除事件监听器（如果有）
        console.log('View2D: 资源已清理');
    }
}

// 全局实例（单例模式）
let _view2DInstance = null;

/**
 * 获取View2D单例
 */
function getView2D() {
    if (_view2DInstance === null) {
        _view2DInstance = new View2D();
    }
    return _view2DInstance;
}

/**
 * 初始化View2D
 */
function initializeView2D() {
    const view2D = getView2D();
    return view2D.initialize();
}
