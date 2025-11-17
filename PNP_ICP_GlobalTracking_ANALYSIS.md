# PnP → ICP → 全局追踪配准流程完整分析

## 概述

这是一个三阶段假肢位姿配准系统：
1. **PnP阶段** - 基于用户标记的对应点，计算初始变换（Mesh → Mocap标记）
2. **ICP阶段** - 使用迭代最近点算法优化变换
3. **全局追踪** - 在多帧上逐帧跟踪，传播位姿信息

关键特点：
- **坐标系统一为毫米(mm)**
- **PnP直接计算Mesh → Camera变换** (Kabsch算法)
- **ICP基于3D点云匹配，无需对应点对**
- **全局追踪使用后向链式更新**
- **2D投影仅使用相机内参K（不再用外参）**

---

## 1. 用户交互 → PnP计算

### 1.1 用户操作（假肢标注模式）

```
前端 (View3D + ProsthesisManager)
  ↓
用户在3D视图点击Marker和网格顶点
  ↓
建立对应点对：{marker_idx, marker_3d[mm], mesh_vertex_idx, mesh_point_3d[mm]}
  ↓
点击 "计算PnP" 按钮
  ↓
registration_panel.js: _handleComputePnP()
```

### 1.2 PnP请求的数据结构

**前端发送 (registration_panel.js:264-272)**

```javascript
const payload = {
    correspondences: correspondences.map(corr => ({
        marker_idx: corr.marker_idx,           // 整数索引
        marker_3d: corr.marker_3d,             // [x,y,z] 毫米(mm)
        mesh_point_3d: corr.mesh_point_3d,     // [x,y,z] 毫米(mm) ← 已在PM中转换
        mesh_vertex_idx: corr.mesh_vertex_idx  // 整数
    })),
    frame_idx: this.prosthesisManager.currentFrameIdx  // 当前帧号
};
```

**关键点**：
- `marker_3d` = 该帧的mocap标记坐标（来自frame_data）
- `mesh_point_3d` = STL网格顶点坐标（已通过prosthesis_manager转换为mm）
- **单位统一为毫米**

### 1.3 后端PnP计算 (backend/api.py:solve_rigid_transform)

**Kabsch算法** - 计算刚性变换: `target ≈ R * source + t`

```python
def solve_rigid_transform(source_points, target_points):
    """
    Args:
        source_points: (N, 3) 网格点 [mm]
        target_points: (N, 3) marker点 [mm]
    Returns:
        rotation:  3x3 旋转矩阵
        translation: 3x1 平移向量 [mm]
    """
    # 步骤1：中心化
    src_centroid = np.mean(source_points, axis=0)
    tgt_centroid = np.mean(target_points, axis=0)
    src_centered = source_points - src_centroid
    tgt_centered = target_points - tgt_centroid
    
    # 步骤2：SVD求解最优旋转
    H = src_centered.T @ tgt_centered           # 协方差矩阵
    U, _, Vt = np.linalg.svd(H)
    R = Vt.T @ U.T                              # 旋转矩阵
    
    # 确保det(R)=+1（避免反射）
    if np.linalg.det(R) < 0:
        Vt[-1, :] *= -1
        R = Vt.T @ U.T
    
    # 步骤3：计算平移
    t = tgt_centroid - R @ src_centroid
    
    return R, t
```

**变换定义**：
```
marker_3d = R * mesh_point_3d + t
```

**返回数据结构** (backend/api.py:328-336)

```json
{
  "rotation": [[r00, r01, r02], [r10, r11, r12], [r20, r21, r22]],  // 3x3
  "translation": [tx, ty, tz],                                        // 3元素向量[mm]
  "rmse": 2.5,                                                        // 均方根误差[mm]
  "frame_idx": 0,
  "num_correspondences": 5
}
```

---

## 2. PnP结果接收与可视化

### 2.1 前端接收PnP结果

**registration_panel.js:285-295**

```javascript
if (response.ok && result.status === 'ok') {
    this.latestPnPResult = result.data;
    
    // 更新UI状态显示
    const rmseText = result.data && typeof result.data.rmse === 'number'
        ? `RMSE ${result.data.rmse.toFixed(2)}mm`
        : '完成';
    this.pnpStatusEl.textContent = `✅ ${rmseText}`;
    
    // 关键：通知应用处理PnP结果
    if (this.app && typeof this.app.handlePnPResult === 'function') {
        this.app.handlePnPResult(result.data);
    }
}
```

### 2.2 App处理PnP结果 (app.js:537-545)

```javascript
async handlePnPResult(result) {
    if (!result) return;
    
    // 保存最后一个PnP结果
    this.lastPnPResult = result;
    
    // 提取帧号
    const frameIdx = Number.isFinite(result.frame_idx) 
        ? result.frame_idx 
        : this.currentFrameIdx;
    
    // 存储该帧的变换
    this._storeFrameTransform(frameIdx, result);
    
    // 如果是当前帧，立即显示假肢
    if (frameIdx === this.currentFrameIdx) {
        await this._applyProsthesisVisualization(result);
    }
}
```

### 2.3 存储与应用变换 (app.js:677-698)

**存储帧变换**

```javascript
_storeFrameTransform(frameIdx, transform, silent = false) {
    if (!Number.isFinite(frameIdx) || !transform || !transform.rotation || !transform.translation) 
        return;
    
    const normalized = {
        rotation: this._cloneMatrix(transform.rotation),      // 深拷贝
        translation: transform.translation.slice()             // 深拷贝
    };
    
    // 以frameIdx为key存储在Map中
    this.frameTransforms.set(frameIdx, normalized);
    
    if (!silent && frameIdx === this.currentFrameIdx) {
        this._applyProsthesisVisualization(normalized);
    }
}
```

**frameTransforms数据结构**

```javascript
Map: {
  0 → {rotation: [[...], [...], [...]], translation: [tx, ty, tz]},
  1 → {rotation: [[...], [...], [...]], translation: [tx, ty, tz]},
  ...
}
```

### 2.4 3D可视化 - 显示假肢网格 (view_3d.js:835-858)

```javascript
async showProsthesisTransform(transformResult) {
    // 加载STL网格
    const geometry = await this._ensureProsthesisGeometry();
    
    if (!this.prosthesisMesh) {
        // 创建Three.js网格
        this.prosthesisMaterial = new THREE.MeshPhongMaterial({
            color: 0xffa500,
            opacity: 0.35,
            side: THREE.DoubleSide
        });
        this.prosthesisMesh = new THREE.Mesh(geometry, this.prosthesisMaterial);
        this.prosthesisMesh.matrixAutoUpdate = false;  // 手动控制矩阵
        this.scene.add(this.prosthesisMesh);
    }
    
    // 关键：构造4x4变换矩阵
    const matrix = this._matrixFromTransform(
        transformResult.rotation,
        transformResult.translation
    );
    
    // 应用到网格
    this.prosthesisMesh.matrix.copy(matrix);
    this.prosthesisMesh.visible = true;
}
```

**矩阵构造 (view_3d.js:934-946)**

```javascript
_matrixFromTransform(rotation, translation) {
    const r = rotation;
    const t = translation;
    const matrix = new THREE.Matrix4();
    
    // 4x4齐次变换矩阵
    //  | R(3x3)  t(3x1) |
    //  | 0 0 0   1      |
    matrix.set(
        r[0][0], r[0][1], r[0][2], t[0],
        r[1][0], r[1][1], r[1][2], t[1],
        r[2][0], r[2][1], r[2][2], t[2],
        0,       0,       0,       1
    );
    return matrix;
}
```

**Three.js应用效果**：
- STL网格的所有顶点都被乘以这个4x4矩阵
- 结果：网格从本地坐标系变换到mocap相机坐标系中

### 2.5 2D投影 - 画布上显示假肢 (app.js:577-666)

**流程**：

```
PnP结果有效?
  ↓ 是
从3D视图获取采样的网格三角形
  ↓
app._applyTransformToPoints()
  - 应用 PnP 变换：point_camera = R * point_mesh + t
  - 输出：变换后的点数组
  ↓
view2D.updateProsthesisOverlay()
  - 输入：{positions: Float32Array, triangles: Uint32Array}
  - 渲染三角形：投影、剪裁、填充
```

**关键代码 (app.js:797-822)**

```javascript
_applyTransformToPoints(pointsArray, rotation, translation) {
    // 将3x3旋转矩阵展平为9个元素的行优先数组
    const rotMatrix = [
        rotation[0][0], rotation[0][1], rotation[0][2],
        rotation[1][0], rotation[1][1], rotation[1][2],
        rotation[2][0], rotation[2][1], rotation[2][2]
    ];
    
    const tx = translation[0];
    const ty = translation[1];
    const tz = translation[2];
    
    const transformed = new Float32Array(pointsArray.length);
    
    // 对每个点应用变换
    for (let i = 0; i < pointsArray.length; i += 3) {
        const x = pointsArray[i];
        const y = pointsArray[i + 1];
        const z = pointsArray[i + 2];
        
        // R * p + t
        transformed[i] = rotMatrix[0] * x + rotMatrix[1] * y + rotMatrix[2] * z + tx;
        transformed[i + 1] = rotMatrix[3] * x + rotMatrix[4] * y + rotMatrix[5] * z + ty;
        transformed[i + 2] = rotMatrix[6] * x + rotMatrix[7] * y + rotMatrix[8] * z + tz;
    }
    
    return transformed;
}
```

**2D投影 (view_2d.js:237-368)**

```javascript
_drawProsthesisTriangles(data) {
    // data = {positions: Float32Array[mm], triangles: Uint32Array}
    // positions已经是相机坐标系 (经过PnP变换)
    
    const positions = data.positions;
    const triangles = data.triangles;
    
    // 预先投影所有顶点
    const projected = [];
    
    for (let i = 0; i < positions.length; i += 3) {
        const point = [positions[i], positions[i + 1], positions[i + 2]];
        
        // 仅使用内参K投影（已在相机坐标系，无需外参）
        const proj = this._projectPointFromCameraFrame(point);
        
        if (proj) {
            const canvasX = proj[0] * this.scale;
            const canvasY = proj[1] * this.scale;
            projected.push({x: canvasX, y: canvasY, valid: true});
        } else {
            projected.push({valid: false});
        }
    }
    
    // 绘制三角形
    this.ctx.fillStyle = '#ffaa00';
    this.ctx.globalAlpha = 0.5;
    
    for (let i = 0; i < triangles.length; i += 3) {
        const p0 = projected[triangles[i]];
        const p1 = projected[triangles[i + 1]];
        const p2 = projected[triangles[i + 2]];
        
        if (!p0.valid || !p1.valid || !p2.valid) continue;
        
        // 绘制填充三角形
        this.ctx.beginPath();
        this.ctx.moveTo(p0.x, p0.y);
        this.ctx.lineTo(p1.x, p1.y);
        this.ctx.lineTo(p2.x, p2.y);
        this.ctx.closePath();
        this.ctx.fill();
        this.ctx.stroke();
    }
}
```

**投影方法 (view_2d.js:190-232)**

```javascript
_projectPointFromCameraFrame(point) {
    // 已经在相机坐标系中，仅使用内参K投影
    const [x, y, z] = point;
    
    // 深度检查
    if (z <= 1e-3) return null;  // 在相机后面或太近
    
    // 归一化坐标
    let xn = x / z;
    let yn = y / z;
    
    // 应用径向和切向畸变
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
    const fx = this.cameraK[0][0];
    const fy = this.cameraK[1][1];
    const cx = this.cameraK[0][2];
    const cy = this.cameraK[1][2];
    
    const u = fx * xn + cx;
    const v = fy * yn + cy;
    
    return [u, v];  // 像素坐标
}
```

**关键点**：
- PnP变换后的点已经在**相机坐标系**中
- 2D投影只需使用**内参K**，不再需要外参R/T
- 这是因为：marker_3d（mocap数据）本身就在相机坐标系中！

---

## 3. ICP细化

### 3.1 ICP请求与初始化

**用户点击"计算ICP"按钮 (registration_panel.js:316-384)**

```javascript
async _handleComputeICP() {
    const payload = {
        pnp_result: this.latestPnPResult,       // 上一步的PnP结果
        frame_idx: this.app.getCurrentFrameIdx(),
        prosthesis_marker_indices: [5, 7, 12, 15],  // 假肢上的marker索引
        correspondences: [...]                   // 前端设置的对应点（仅用于诊断）
    };
    
    const response = await fetch('/api/compute_icp', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload)
    });
}
```

**关键区别**：
- PnP使用：前端提供的**对应点对**
- ICP使用：只使用**marker索引**，无需对应点对
- ICP自动找最近点配对

### 3.2 后端ICP算法 (backend/api.py:657-761)

**初始化 (api.py:663-679)**

```python
def run_icp(marker_points,      # marker云[mm] (N, 3)
            R_init,             # PnP的初始旋转
            t_init,             # PnP的初始平移
            correspondence_pairs=None,
            max_iterations=50,
            threshold=20.0,     # mm
            min_inliers=3):
    
    mesh_vertices = get_prosthesis_mesh_vertices()  # 从STL加载
    mesh_tree = cKDTree(mesh_vertices)              # KD树用于快速查询
    
    R_curr = R_init.copy()
    t_curr = t_init.copy()
    
    for iteration in range(max_iterations):
        # ... 迭代逻辑
```

**核心循环 (api.py:681-752)**

```python
for iteration in range(max_iterations):
    # 步骤1：对每个marker找网格上最近的点
    matched_src = []    # 网格点（mesh local坐标）
    matched_tgt = []    # marker点
    
    for marker in marker_points:
        # 在相机坐标系中找最近的mesh点
        marker_local = R_curr.T @ (marker - t_curr)  # 逆变换到mesh本地
        dist, idx = mesh_tree.query(marker_local, k=1)
        
        mesh_local = mesh_vertices[idx]
        mesh_world = R_curr @ mesh_local + t_curr  # 正变换回相机坐标
        
        # 距离阈值检查（ICP鲁棒性）
        if np.linalg.norm(mesh_world - marker) <= dynamic_threshold:
            matched_src.append(mesh_local)
            matched_tgt.append(marker)
    
    # 步骤2：用Kabsch解配对
    src_points = np.vstack(matched_src)
    tgt_points = np.vstack(matched_tgt)
    
    R_delta, t_delta, residuals = solve_rigid_transform(src_points, tgt_points)
    
    # 步骤3：更新当前变换
    R_curr = R_delta   # ← 注意：直接替换，不是复合！
    t_curr = t_delta
    
    # 步骤4：检查收敛
    if np.max(residuals) < 1e-3:
        break
    if np.linalg.norm(t_delta) < 1e-4 and np.linalg.norm(R_delta - np.eye(3)) < 1e-4:
        break
```

**重要细节**：
- ICP在**mesh本地坐标系**中进行距离查询（利用KD树）
- 然后在**相机坐标系**中重新求解刚性变换
- **不是累积旋转**，而是每次重新计算整个变换

### 3.3 ICP结果处理

**返回数据结构** (api.py:440-450)

```json
{
  "rotation": [[r00, r01, r02], [r10, r11, r12], [r20, r21, r22]],
  "translation": [tx, ty, tz],
  "rmse": 1.8,
  "num_inliers": 4,
  "iterations": 12,
  "used_icp": true,
  "frame_idx": 0
}
```

**前端接收 (app.js:547-555)**

```javascript
async handleICPResult(result) {
    if (!result) return;
    
    this.lastICPResult = result;
    const frameIdx = Number.isFinite(result.frame_idx) 
        ? result.frame_idx 
        : this.currentFrameIdx;
    
    this._storeFrameTransform(frameIdx, result);
    if (frameIdx === this.currentFrameIdx) {
        await this._applyProsthesisVisualization(result);
    }
}
```

**与PnP结果的处理方式完全相同**：
1. 保存到 `frameTransforms` 中
2. 更新3D和2D可视化

---

## 4. 全局追踪 - 多帧传播

### 4.1 启动全局追踪

**用户操作 (registration_panel.js:386-480)**

```javascript
async _handleGlobalRegistration() {
    // 使用ICP结果作为基准
    const baseResult = this.latestICPResult || this.latestPnPResult;
    
    const startFrame = parseInt(this.startFrameInput.value) || 0;
    const endFrame = parseInt(this.endFrameInput.value) || startFrame;
    
    const payload = {
        icp_result: baseResult,                    // 初始变换
        initial_frame: 用户选择的基准帧,
        start_frame: startFrame,
        end_frame: endFrame,
        prosthesis_marker_indices: [5, 7, 12, 15]
    };
    
    // 后台启动异步任务
    const response = await fetch('/api/global_registration', {
        method: 'POST',
        body: JSON.stringify(payload)
    });
    
    this.globalJobId = response.data.job_id;
    
    // 定期轮询状态
    this._scheduleGlobalStatusPoll(500);  // 每500ms查询一次
}
```

### 4.2 后端全局追踪 (api.py:856-945)

**初始化**

```python
def _run_global_registration_job(job_id, payload):
    icp_result = payload.get('icp_result')
    start_frame = int(payload.get('start_frame'))
    end_frame = int(payload.get('end_frame'))
    marker_indices = payload.get('prosthesis_marker_indices')
    
    # 从基准帧的ICP结果开始
    R_curr = np.asarray(icp_result.get('rotation'))
    t_curr = np.asarray(icp_result.get('translation')).reshape(3)
    
    transforms = []  # 累积所有帧的结果
    
    for frame in range(start_frame, end_frame + 1):
        frame_data = loader.get_frame_data(frame)
        marker_points = extract_marker_points(frame_data, marker_indices)
        
        # 关键：使用前一帧的变换作为初值
        if marker_points.shape[0] >= ICP_MIN_INLIERS:
            try:
                R_curr, t_curr, stats = run_icp(
                    marker_points,
                    R_curr,           # ← 前一帧的结果
                    t_curr,           # ← 前一帧的结果
                    max_iterations=GLOBAL_TRACK_MAX_ITER,  # 每帧只迭代10次（快）
                    threshold=ICP_THRESHOLD * 3.0        # 阈值放宽
                )
            except Exception as exc:
                stats['rmse'] = None
        
        # 存储该帧的结果
        transforms.append({
            'frame_idx': frame,
            'rotation': R_curr.tolist(),
            'translation': t_curr.tolist(),
            'rmse': stats['rmse'],
            'num_inliers': stats['num_inliers']
        })
        
        # 进度报告
        if processed % 10 == 0:
            _update_job(job_id, progress=processed, message=f'Processed {processed}/{total_frames}')
```

**全局追踪的关键特点**：
1. **后向链式更新**：每帧使用前一帧的结果作为初值
2. **快速迭代**：每帧仅10次迭代（vs PnP/ICP的50次）
3. **动态阈值**：3倍的ICP阈值，更容易接受匹配
4. **可恢复**：如果某帧marker不足，保持前一帧的变换

### 4.3 轮询与显示进度

**前端轮询 (registration_panel.js:502-552)**

```javascript
async _pollGlobalJobStatus() {
    const url = `/api/global_registration/status?job_id=${this.globalJobId}`;
    const response = await fetch(url);
    const result = await response.json();
    
    const data = result.data;
    this.globalProgressTextEl.textContent = data.message;
    
    const percent = Math.min(100, Math.round((data.progress / data.total) * 100));
    this.globalProgressFillEl.style.width = `${percent}%`;
    
    if (data.state === 'completed') {
        this._fetchGlobalJobResult();
    } else if (data.state === 'failed') {
        // 错误处理
    } else {
        // 继续轮询
        this._scheduleGlobalStatusPoll(500);
    }
}
```

### 4.4 获取和应用全局结果

**获取结果 (registration_panel.js:554-595)**

```javascript
async _fetchGlobalJobResult() {
    const url = `/api/global_registration/result?job_id=${this.globalJobId}`;
    const response = await fetch(url);
    const result = await response.json();
    
    if (result.status === 'ok') {
        this.latestGlobalResult = result.data;
        
        // 通知应用处理
        if (this.app && typeof this.app.handleGlobalResult === 'function') {
            this.app.handleGlobalResult(result.data);
        }
    }
}
```

**应用结果 (app.js:557-575)**

```javascript
handleGlobalResult(result) {
    this.latestGlobalResult = result;
    
    // result.transforms = [{frame_idx, rotation, translation, rmse}, ...]
    result.transforms.forEach(t => {
        if (Number.isFinite(t.frame_idx)) {
            // 保存每一帧的变换
            this._storeFrameTransform(t.frame_idx, t, true);
        }
    });
    
    // 立即显示当前帧
    this._applyFrameTransform(this.currentFrameIdx);
}
```

**全局结果数据结构**

```json
{
  "start_frame": 0,
  "end_frame": 100,
  "transforms": [
    {
      "frame_idx": 0,
      "rotation": [[...], [...], [...]],
      "translation": [tx, ty, tz],
      "rmse": 2.1,
      "num_inliers": 4
    },
    {
      "frame_idx": 1,
      "rotation": [[...], [...], [...]],
      "translation": [tx, ty, tz],
      "rmse": 2.0,
      "num_inliers": 4
    },
    ...
  ],
  "total_frames": 101,
  "processed_frames": 101
}
```

---

## 5. 坐标系统一致性分析

### 5.1 坐标系定义

| 坐标系 | 定义 | 包含物体 |
|--------|------|---------|
| **Mesh本地坐标** | STL文件中的坐标 | 假肢网格顶点（原始STL坐标）|
| **相机坐标系** | Mocap标记所在的坐标系 | Mocap标记点（marker_3d） |
| **相机像素坐标** | 2D图像坐标 | 投影点 (u, v) |

### 5.2 变换链

#### PnP变换

```
Mesh本地 → 相机坐标
  P_camera = R * P_mesh + t
```

其中：
- `P_mesh` = 网格顶点（STL坐标，已转为mm）
- `P_camera` = 相机坐标系中的点（mm）
- `R` = 3x3旋转矩阵
- `t` = 平移向量（mm）

#### 2D投影

```
相机坐标 → 像素坐标
  P_camera = [X, Y, Z]
  p_pixel = K @ (P_camera / Z)
  
其中 K = [[fx, 0, cx], [0, fy, cy], [0, 0, 1]]
```

**关键理解**：
- mocap的 `marker_3d` 已经在**相机坐标系**中
- PnP直接计算 **Mesh → 相机** 的变换
- 2D投影不需要外参，只需内参K

### 5.3 单位一致性

所有计算坚持**毫米(mm)**单位：

| 数据来源 | 单位 | 检查 |
|---------|------|------|
| STL网格顶点 | 毫米(mm) | `PROSTHESIS_STL_TO_MM` 缩放因子 |
| Mocap标记 | 毫米(mm) | frame_data中的coordinates |
| 变换平移 | 毫米(mm) | 在api.py中打印并检查 |
| ICP阈值 | 毫米(mm) | `ICP_THRESHOLD = 20.0` |

**单位检查点** (api.py:267-281)

```python
# PnP验证mesh_point是否在网格表面
dist_to_mesh_mm, _ = mesh_tree_mm.query(mesh_point, k=1)

if not np.isfinite(dist_to_mesh_mm) or dist_to_mesh_mm > 50.0:
    return jsonify({
        'status': 'error',
        'message': (
            f'mesh_point_3d at index {i} is not near the mesh '
            f'(nearest distance {dist_to_mesh_mm:.1f}mm). '
            'Ensure coordinates are in mm'
        )
    }), 400
```

---

## 6. 完整数据流示意图

```
┌─────────────────────────────────────────────────────────────┐
│                     用户交互（前端）                          │
│  选择Marker + Mesh顶点 → 建立对应点对                         │
└─────────────────────────────────────────────────────────────┘
                           ↓
                    点击"计算PnP"
                           ↓
┌─────────────────────────────────────────────────────────────┐
│                  registration_panel._handleComputePnP()      │
│  构建payload: {correspondences[], frame_idx}                │
│  单位：毫米(mm)                                              │
└─────────────────────────────────────────────────────────────┘
                           ↓
┌─────────────────────────────────────────────────────────────┐
│                   /api/compute_pnp (后端)                    │
│  Kabsch算法: target = R * source + t                        │
│  返回: {rotation(3x3), translation(3x1), rmse}             │
└─────────────────────────────────────────────────────────────┘
                           ↓
┌─────────────────────────────────────────────────────────────┐
│               app.handlePnPResult(result)                    │
│  1. 保存: frameTransforms[frameIdx] = {R, t}               │
│  2. 3D可视化: view3D.showProsthesisTransform()             │
│  3. 2D投影: view2D.updateProsthesisOverlay()               │
└─────────────────────────────────────────────────────────────┘
                           ↓
                    点击"计算ICP"
                           ↓
┌─────────────────────────────────────────────────────────────┐
│                  /api/compute_icp (后端)                     │
│  输入: PnP结果 + marker索引（无需对应点对）                  │
│  迭代: 找最近点 → Kabsch → 更新变换                         │
│  返回: {rotation, translation, rmse, iterations}           │
└─────────────────────────────────────────────────────────────┘
                           ↓
┌─────────────────────────────────────────────────────────────┐
│               app.handleICPResult(result)                    │
│  更新frameTransforms[frameIdx]（覆盖PnP结果）               │
│  重新可视化                                                  │
└─────────────────────────────────────────────────────────────┘
                           ↓
                  点击"全局追踪(1-100帧)"
                           ↓
┌─────────────────────────────────────────────────────────────┐
│              /api/global_registration (后端)                │
│  使用ICP作为初值，逐帧传播：                                 │
│  Frame 0: R_0, t_0 = ICP结果                               │
│  Frame 1: R_1, t_1 = ICP(Frame1, R_0, t_0初值)             │
│  Frame 2: R_2, t_2 = ICP(Frame2, R_1, t_1初值)             │
│  ...                                                         │
│  返回: {transforms: [{frame_idx, R, t, rmse}, ...]}       │
└─────────────────────────────────────────────────────────────┘
                           ↓
┌─────────────────────────────────────────────────────────────┐
│          app.handleGlobalResult(result)                      │
│  遍历所有frames，保存frameTransforms                         │
│  用户可以浏览所有帧的假肢位姿                                │
└─────────────────────────────────────────────────────────────┘
```

---

## 7. 为什么3D显示正确的关键要点

### 关键1：PnP直接计算Mesh → Marker变换

```python
# solve_rigid_transform(mesh_points, marker_points) 返回：
# marker = R * mesh + t
```

这个变换直接将**mesh本地坐标**变换到**相机坐标系**（marker所在的坐标系）。

### 关键2：Three.js自动应用变换

```javascript
const matrix = _matrixFromTransform(R, t);  // 4x4齐次矩阵
prosthesisMesh.matrix.copy(matrix);         // 应用到网格

// Three.js自动对所有顶点应用：vertex_world = matrix * vertex_local
```

所有网格顶点都被乘以这个4x4矩阵，结果就在**相机坐标系**中。

### 关键3：2D投影使用正确的投影方程

```javascript
// 输入：已在相机坐标系的点 P_camera = [X, Y, Z]
// 投影：p_pixel = K @ (P_camera / Z)

const xn = X / Z;
const yn = Y / Z;
const u = fx * xn + cx;
const v = fy * yn + cy;
```

使用的是**相机内参K**，不需要外参，因为点已经在相机坐标系中。

---

## 8. 关键数据结构速查表

### PnP结果

```javascript
{
  rotation: [[3x3矩阵]],           // 行优先
  translation: [tx, ty, tz],      // mm
  rmse: 2.5,                      // mm
  frame_idx: 0
}
```

### ICP结果

```javascript
{
  rotation: [[3x3矩阵]],
  translation: [tx, ty, tz],      // mm
  rmse: 1.8,
  num_inliers: 4,
  iterations: 12,
  used_icp: true,
  frame_idx: 0
}
```

### 全局追踪结果

```javascript
{
  transforms: [
    {frame_idx, rotation, translation, rmse, num_inliers},
    ...
  ],
  total_frames: 101,
  processed_frames: 101
}
```

### frameTransforms（内存Map）

```javascript
Map: {
  0 → {rotation: [[3x3]], translation: [tx, ty, tz]},
  1 → {rotation: [[3x3]], translation: [tx, ty, tz]},
  ...
}
```

---

## 9. 调试技巧

### 9.1 检查单位一致性

```python
# 后端日志查看
[PnP] Mesh(mm) vertex_count=25432
[PnP] Markers bbox(mm): min=[100, 200, 300] max=[600, 800, 900]
[PnP] corr#0 marker_idx=5 mesh_pt=[200, 150, 100] marker_pt=[180, 160, 120]
```

### 9.2 验证变换质量

```python
[PnP] R angle=45.23deg t_norm=1234.56mm
[ICP] refined: rmse=1.8 angle=45.02deg t_norm=1230.12mm
[GlobalTrack] frame=50 rmse=1.9 angle=45.15deg t_norm=1232.45mm
```

### 9.3 前端浏览器控制台诊断

```javascript
// 检查当前帧的变换
const transform = app.frameTransforms.get(0);
console.log('Frame 0 transform:', transform);

// 检查prosthesis overlay数据
console.log('Overlay data:', app.view2D.prosthesisOverlayPoints);

// 打印3D网格在相机坐标系中的范围
const triangles = app.view3D.getSampledProsthesisTriangles(100);
console.log('Triangle data:', triangles);
```

### 9.4 常见问题

**问**：为什么2D显示的假肢位置和3D不匹配？

**答**：
- 检查2D投影的摄像机参数是否正确设置
- 确认使用的是**相机坐标系投影**，不是双变换
- 查看view_2d.js的 `_projectPointFromCameraFrame()` 是否被调用

**问**：ICP为什么没有改进PnP结果？

**答**：
- 检查 `num_inliers` 是否足够（≥3个）
- 验证marker索引是否正确
- 查看ICP日志中的距离信息

**问**：全局追踪为什么在某帧停止更新？

**答**：
- 该帧可能没有足够的marker（< 3个）
- ICP失败时会保持前一帧的变换
- 检查 `used_icp` 标志和 `rmse` 值

---

## 总结

这个系统通过**三阶段配准**实现假肢位姿追踪：

1. **PnP** - 基于用户标记的对应点，计算初始变换
2. **ICP** - 自动最近点配对，优化变换质量
3. **全局追踪** - 后向链式传播，覆盖多帧

关键设计点：
- **坐标系统一为毫米**，避免单位混淆
- **PnP直接变换到相机坐标系**，使2D投影简化
- **无需双变换**，投影仅使用内参K
- **后向链式更新**，实现时间一致性

