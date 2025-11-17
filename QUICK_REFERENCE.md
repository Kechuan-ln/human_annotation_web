# PnP → ICP → 全局追踪 - 快速参考

## 三阶段流程一览表

| 阶段 | 输入 | 处理逻辑 | 输出 | 坐标系 |
|------|------|---------|------|--------|
| **PnP** | 用户标记的对应点对(5对) | Kabsch SVD算法 | 旋转矩阵+平移向量 | Mesh→Camera |
| **ICP** | PnP结果+marker索引 | 迭代最近点配对 | 优化后的R/t | Mesh→Camera |
| **全局追踪** | ICP结果+帧范围 | 后向链式迭代 | 所有帧的R/t数组 | Mesh→Camera |

## 关键概念速查

### 1. PnP变换方程
```
marker_3d[camera] = R @ mesh_point_3d[local] + t
```

### 2. 数据流向
```
前端对应点 → PnP (R,t) → 3D网格(Three.js)
                          ↓ 采样网格三角形
                          应用PnP变换
                          ↓
                          2D投影(内参K only)
                          ↓
                          Canvas画布
```

### 3. 单位检查表
- STL网格：毫米(mm) ✓
- Mocap标记：毫米(mm) ✓
- 平移向量：毫米(mm) ✓
- ICP阈值：20mm ✓

### 4. 坐标系三层结构
```
Mesh本地坐标系 ──(PnP R,t)──> 相机坐标系 ──(内参K)──> 像素坐标系
   (STL文件)                  (Mocap标记)           (2D图像)
```

## 核心算法代码位置

| 功能 | 前端位置 | 后端位置 |
|------|---------|---------|
| PnP计算 | registration_panel.js:250 | api.py:184-343 (solve_rigid_transform) |
| PnP结果显示 | app.js:537-666 | - |
| 3D网格变换 | view_3d.js:835-858 (_matrixFromTransform) | - |
| 2D投影 | view_2d.js:237-368 (_drawProsthesisTriangles) | - |
| ICP迭代 | registration_panel.js:316 | api.py:657-761 (run_icp) |
| 全局追踪 | registration_panel.js:386 | api.py:856-945 (_run_global_registration_job) |

## 三个最关键的理解

### ✓ 理解1：PnP结果是最终变换
```
不需要二次外参变换！
marker_3d 已经在相机坐标系中
PnP的R/t直接把mesh变换到这个坐标系
```

### ✓ 理解2：2D投影不需要外参
```
_projectPointFromCameraFrame()只用内参K：
p_pixel = K @ (P_camera / Z)

没有 R_extern @ P_world 这一步！
因为P_camera已经是相机坐标了
```

### ✓ 理解3：全局追踪是后向链式
```
Frame_0: R_0, t_0 = ICP结果
Frame_1: R_1, t_1 = run_icp(..., R_0初值, t_0初值)
Frame_2: R_2, t_2 = run_icp(..., R_1初值, t_1初值)
                    ↑ 使用前一帧！
```

## 常见问题排查

| 问题 | 可能原因 | 解决方案 |
|------|--------|--------|
| 3D假肢位置错误 | PnP RMSE太高 | 检查对应点对质量，重新标记 |
| 2D投影不可见 | Z值为负 | 检查变换方向是否反向 |
| ICP未改进 | marker不足 | 确认选择了≥3个假肢marker |
| 全局追踪某帧停滞 | marker丢失 | 正常现象，保持前一帧值 |

## 数据验证检查列表

- [ ] 对应点bbox合理（通常100-1000mm范围）
- [ ] PnP RMSE < 5mm
- [ ] ICP RMSE < 3mm  
- [ ] 全局追踪RMSE稳定在±0.5mm变化
- [ ] 旋转角度合理（<90度）
- [ ] 平移幅度合理（<2000mm）
- [ ] 2D投影点在画布内（0-1920, 0-1080）

## 调试打印位置

**后端日志** (api.py):
```python
[PnP] corr#0 marker_idx=5 mesh_pt=[200,150,100] marker_pt=[180,160,120]
[ICP] iter=5 rmse=1.8 inliers=4 threshold=20.0
[GlobalTrack] frame=50 rmse=1.9 angle=45.15deg t_norm=1232.45mm
```

**前端日志** (浏览器console):
```javascript
app.frameTransforms.get(0)  // 查看帧变换
app.view3D.prosthesisMesh.matrix  // 查看3D网格矩阵
app.view2D.prosthesisOverlayPoints  // 查看2D数据
```

## 文件修改指南

### 改变ICP阈值
**文件**: `backend/api.py:40`
```python
ICP_THRESHOLD = 20.0  # 改为你需要的值(mm)
```

### 改变全局追踪速度
**文件**: `backend/api.py:42`
```python
GLOBAL_TRACK_MAX_ITER = 10  # 每帧迭代次数，越多越准但越慢
```

### 改变STL单位
**文件**: `backend/api.py:55`
```python
PROSTHESIS_STL_TO_MM = float(os.environ.get('PROSTHESIS_STL_TO_MM', '1.0'))
# 如果STL是米：改为1000.0
# 如果STL是毫米：改为1.0
```

## 性能参考

| 操作 | 时间 |
|------|------|
| PnP (5对点, Kabsch) | <10ms |
| ICP (1帧, 50迭代) | 100-500ms |
| 全局追踪 (100帧, 10迭代/帧) | 10-20秒 |
| 2D投影 (2000三角形) | <50ms |

---

**详细文档**: 见 `PNP_ICP_GlobalTracking_ANALYSIS.md`

