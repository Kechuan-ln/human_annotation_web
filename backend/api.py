#!/usr/bin/env python3
"""
统一标注工具 - 后端API服务器

提供RESTful API用于：
- 加载mocap数据
- 获取帧数据
- PnP配准计算
- ICP细化
- 全局追踪
"""

from flask import Flask, request, jsonify
from flask_cors import CORS
import json
import sys
import base64
import cv2
import numpy as np
from scipy.spatial import cKDTree
from pathlib import Path
import os
import threading
import uuid
import time

# 添加backend目录到Python路径
sys.path.insert(0, str(Path(__file__).parent))
from data_loader import get_data_loader

app = Flask(__name__)
CORS(app)  # 允许跨域请求

# 全局数据加载器（懒加载）
_loader = None
_mesh_vertices = None

# ICP参数
ICP_MAX_ITER = 50
ICP_THRESHOLD = 20.0  # mm
ICP_MIN_INLIERS = 3
GLOBAL_TRACK_MAX_ITER = 10

GLOBAL_JOBS = {}
GLOBAL_JOBS_LOCK = threading.Lock()
GLOBAL_POLL_INTERVAL = 0.1

# 使用项目内置的STL，确保与前端一致。如需覆盖，可设置环境变量 PROSTHESIS_STL_PATH
DEFAULT_STL_PATH = (Path(__file__).parent.parent / 'assets' / 'mesh' / 'xiborgnu.STL').resolve()
PROSTHESIS_STL_PATH = Path(os.environ.get('PROSTHESIS_STL_PATH', str(DEFAULT_STL_PATH)))

# STL几何坐标到毫米(mm)的缩放比例：
# - STL为米(m)时：1000.0
# - STL为毫米(mm)时：1.0
PROSTHESIS_STL_TO_MM = float(os.environ.get('PROSTHESIS_STL_TO_MM', '1.0'))

# 调试开关（可根据需要调整输出粒度）
DEBUG_VERBOSE = True

def _rotation_angle_deg(R: np.ndarray) -> float:
    try:
        tr = float(np.trace(R))
        x = max(min((tr - 1.0) / 2.0, 1.0), -1.0)
        return float(np.degrees(np.arccos(x)))
    except Exception:
        return float('nan')

def _bbox_np(points: np.ndarray):
    if points is None or not hasattr(points, 'shape') or points.size == 0:
        return None
    pts = np.asarray(points, dtype=np.float64)
    mins = np.min(pts, axis=0).tolist()
    maxs = np.max(pts, axis=0).tolist()
    return {'min': mins, 'max': maxs}

def get_loader():
    """获取数据加载器（懒加载）"""
    global _loader
    if _loader is None:
        print("初始化数据加载器...")
        _loader = get_data_loader()
        print("✓ 数据加载器初始化完成")
    return _loader

@app.route('/', methods=['GET'])
def index():
    """健康检查"""
    return jsonify({
        'status': 'ok',
        'message': '统一标注工具 API服务器运行中',
        'version': '1.0.0'
    })

@app.route('/api/load_mocap', methods=['GET'])
def load_mocap():
    """加载mocap数据集信息"""
    try:
        loader = get_loader()
        info = loader.get_info()
        return jsonify({
            'status': 'ok',
            'data': info
        })
    except Exception as e:
        return jsonify({
            'status': 'error',
            'message': str(e)
        }), 500

@app.route('/api/get_frame', methods=['GET'])
def get_frame():
    """获取特定帧的数据"""
    try:
        frame_idx = int(request.args.get('frame', 0))
        loader = get_loader()

        # 获取帧数据
        frame_data = loader.get_frame_data(frame_idx)

        return jsonify({
            'status': 'ok',
            'data': frame_data
        })
    except ValueError as e:
        return jsonify({
            'status': 'error',
            'message': str(e)
        }), 400
    except Exception as e:
        return jsonify({
            'status': 'error',
            'message': str(e)
        }), 500

@app.route('/api/get_frame_image', methods=['GET'])
def get_frame_image():
    """获取特定帧的视频图像（base64编码的JPEG，带缓存和优化）"""
    try:
        frame_idx = int(request.args.get('frame', 0))
        quality = int(request.args.get('quality', 50))  # 默认质量50
        scale = float(request.args.get('scale', 0.5))   # 默认50%分辨率

        loader = get_loader()

        # 获取JPEG编码的视频帧（带缓存）
        jpeg_bytes = loader.get_video_frame_jpeg(frame_idx, quality, scale)

        if jpeg_bytes is None:
            return jsonify({
                'status': 'error',
                'message': 'No video available or frame not found'
            }), 404

        # 转换为base64
        img_base64 = base64.b64encode(jpeg_bytes).decode('utf-8')

        # 计算实际尺寸
        original_width = 1920
        original_height = 1080
        actual_width = int(original_width * scale)
        actual_height = int(original_height * scale)

        return jsonify({
            'status': 'ok',
            'data': {
                'frame_idx': frame_idx,
                'image': f'data:image/jpeg;base64,{img_base64}',
                'width': actual_width,
                'height': actual_height
            }
        })
    except ValueError as e:
        return jsonify({
            'status': 'error',
            'message': str(e)
        }), 400
    except Exception as e:
        return jsonify({
            'status': 'error',
            'message': str(e)
        }), 500

@app.route('/api/compute_pnp', methods=['POST'])
def compute_pnp():
    """计算PnP配准"""
    try:
        payload = request.get_json(force=True)
    except Exception as exc:
        return jsonify({'status': 'error', 'message': f'Invalid JSON: {exc}'}), 400

    if not payload:
        return jsonify({'status': 'error', 'message': 'Empty payload'}), 400

    correspondences = payload.get('correspondences', [])
    frame_idx = payload.get('frame_idx')

    if not isinstance(correspondences, list) or len(correspondences) < 3:
        return jsonify({
            'status': 'error',
            'message': 'PnP requires at least 3 correspondences'
        }), 400

    if frame_idx is None:
        return jsonify({'status': 'error', 'message': 'frame_idx is required'}), 400

    try:
        # 从与ICP相同的数据加载器获取数据
        loader = get_loader()
        frame_data = loader.get_frame_data(int(frame_idx))
        markers_3d_all = frame_data.get('markers_3d', []) or []
        if not markers_3d_all:
            return jsonify({'status': 'error', 'message': 'No markers found in frame data'}), 400

        # 使用毫米(mm)网格，并在本函数内部构建KDTree，确保单位一致
        mesh_vertices_mm = get_prosthesis_mesh_vertices()
        mesh_tree_mm = cKDTree(mesh_vertices_mm)
    except Exception as exc:
        return jsonify({'status': 'error', 'message': f'Failed to load frame data: {exc}'}), 400

    try:
        mesh_points = []
        marker_points = []
        marker_indices_used = []

        print(f"[PnP] Processing frame={frame_idx} with {len(markers_3d_all)} markers")
        if DEBUG_VERBOSE:
            print(f"[PnP] Mesh(mm) vertex_count={len(mesh_vertices_mm)}")
            # 打印markers的bbox
            try:
                markers_all_np = np.asarray([m for m in markers_3d_all if m is not None], dtype=np.float64)
                bbox_markers = _bbox_np(markers_all_np)
                if bbox_markers:
                    print(f"[PnP] Markers bbox(mm): min={bbox_markers['min']} max={bbox_markers['max']}")
            except Exception as _:
                pass

        # [新增] 首先检查所有对应点的有效性，并过滤掉无效的对应点
        valid_correspondences = []
        invalid_correspondences = []

        for i, corr in enumerate(correspondences):
            # 期望前端发送 marker_index (索引)
            marker_idx = corr.get('marker_index')
            if marker_idx is None:
                marker_idx = corr.get('marker_idx')  # 兼容 'marker_idx'

            if marker_idx is None:
                invalid_correspondences.append((i, 'Missing marker_index'))
                continue

            try:
                idx = int(marker_idx)
                if not (0 <= idx < len(markers_3d_all)):
                    invalid_correspondences.append((i, f'Invalid marker_index: {idx}'))
                    continue

                # 检查marker在当前frame是否为有效（非null）
                marker_pt = markers_3d_all[idx]
                if marker_pt is None:
                    invalid_correspondences.append((i, f'Marker at index {idx} is null (occluded)'))
                    continue

                # 该对应点有效，添加到有效列表
                valid_correspondences.append(corr)
            except (TypeError, ValueError) as exc:
                invalid_correspondences.append((i, str(exc)))
                continue

        # 检查是否有足够的有效对应点
        if len(valid_correspondences) < 3:
            invalid_indices = [i for i, _ in invalid_correspondences]
            invalid_reasons = [reason for _, reason in invalid_correspondences]
            return jsonify({
                'status': 'error',
                'message': (
                    f'Not enough valid correspondences for PnP (got {len(valid_correspondences)}, need ≥3). '
                    f'{len(invalid_correspondences)} correspondence(ies) are invalid due to occlusion or other issues.'
                ),
                'valid_count': len(valid_correspondences),
                'invalid_count': len(invalid_correspondences),
                'invalid_indices': invalid_indices,
                'invalid_reasons': invalid_reasons
            }), 400

        # [继续处理] 现在使用有效的对应点
        correspondences = valid_correspondences

        for i, corr in enumerate(correspondences):
            # 期望前端发送 mesh_point_3d (3D坐标)
            mesh_pt_raw = corr.get('mesh_point_3d')
            if mesh_pt_raw is None:
                raise ValueError('Missing "mesh_point_3d" in correspondence.')

            # 期望前端发送 marker_index (索引)
            marker_idx = corr.get('marker_index')
            if marker_idx is None:
                marker_idx = corr.get('marker_idx')  # 兼容 'marker_idx'

            idx = int(marker_idx)
            marker_pt = markers_3d_all[idx]

            if len(mesh_pt_raw) != 3:
                raise ValueError('mesh_point_3d must have 3 components')

            mesh_pt = [float(mesh_pt_raw[0]), float(mesh_pt_raw[1]), float(mesh_pt_raw[2])]

            # 单位与坐标系一致性检查：mesh_point_3d 应靠近网格表面
            try:
                dist_to_mesh_mm, _ = mesh_tree_mm.query(mesh_pt, k=1)
            except Exception as _:
                dist_to_mesh_mm = float('inf')
            # 阈值可根据网格密度调整；50mm 显著大于网格顶点间距，用于捕获米/毫米混淆
            if not np.isfinite(dist_to_mesh_mm) or dist_to_mesh_mm > 50.0:
                return jsonify({
                    'status': 'error',
                    'message': (
                        f'PnP rejected: mesh_point_3d at index {i} is not near the mesh '
                        f'(nearest distance {dist_to_mesh_mm:.1f}mm). Ensure coordinates are in mm '
                        'and in the prosthesis mesh frame.'
                    )
                }), 400

            print(f"[PnP] corr#{i} marker_idx={idx} mesh_pt={mesh_pt} marker_pt={marker_pt}")
            mesh_points.append(mesh_pt)
            marker_points.append([float(marker_pt[0]), float(marker_pt[1]), float(marker_pt[2])])
            marker_indices_used.append(idx)

        mesh_points = np.asarray(mesh_points, dtype=np.float64)
        marker_points = np.asarray(marker_points, dtype=np.float64)

        # PnP现在计算的是 Mesh -> Camera 变换
        rotation, translation, residuals = solve_rigid_transform(mesh_points, marker_points)
        rmse = float(np.sqrt(np.mean(residuals ** 2)))
        if DEBUG_VERBOSE:
            ang = _rotation_angle_deg(rotation)
            tnorm = float(np.linalg.norm(translation))
            bbox_mesh_pts = _bbox_np(mesh_points)
            bbox_marker_pts = _bbox_np(marker_points)
            print(
                f"[PnP] R angle={ang:.2f}deg t_norm={tnorm:.2f}mm "
                f"mesh_pts_bbox={bbox_mesh_pts} marker_pts_bbox={bbox_marker_pts}"
            )

        # 调试日志显示有意义的距离（与上面相同的网格/单位）
        try:
            mesh_vertices = mesh_vertices_mm
            mesh_tree = mesh_tree_mm
            print(f"[PnP] frame={frame_idx} rmse={rmse:.3f}mm")
            for idx, (mesh_pt, marker_pt) in enumerate(zip(mesh_points, marker_points)):
                predicted = rotation @ mesh_pt + translation
                err = np.linalg.norm(predicted - marker_pt)
                # 检查逆变换的距离
                marker_local = rotation.T @ (marker_pt - translation)
                dist_to_mesh, _ = mesh_tree.query(marker_local, k=1)
                print(
                    f"[PnP] corr#{idx} marker_idx={marker_indices_used[idx]} "
                    f"err={err:.3f}mm mesh_dist={dist_to_mesh:.3f}mm"
                )
            if DEBUG_VERBOSE and residuals.size > 0:
                res_np = np.asarray(residuals, dtype=np.float64)
                print(
                    f"[PnP] residuals: count={res_np.size} min={res_np.min():.3f} "
                    f"median={np.median(res_np):.3f} max={res_np.max():.3f}"
                )
        except Exception as exc:
            print(f"[PnP] debug logging failed: {exc}")

        result = {
            'rotation': rotation.tolist(),
            'translation': translation.tolist(),
            'rmse': rmse,
            'max_residual': float(np.max(residuals)),
            'residuals': residuals.tolist(),
            'num_correspondences': int(len(correspondences)),
            'frame_idx': frame_idx
        }

        return jsonify({'status': 'ok', 'data': result})

    except ValueError as exc:
        return jsonify({'status': 'error', 'message': str(exc)}), 400
    except Exception as exc:
        return jsonify({'status': 'error', 'message': f'PnP failed: {exc}'}), 500

@app.route('/api/compute_icp', methods=['POST'])
def compute_icp():
    """ICP细化配准"""
    try:
        payload = request.get_json(force=True)
    except Exception as exc:
        return jsonify({'status': 'error', 'message': f'Invalid JSON: {exc}'}), 400

    pnp_result = payload.get('pnp_result')
    frame_idx = payload.get('frame_idx')
    marker_indices = payload.get('prosthesis_marker_indices', [])
    correspondence_pairs = None  # ICP 不使用前端的对应点对

    if pnp_result is None or frame_idx is None:
        return jsonify({'status': 'error', 'message': 'Missing pnp_result or frame_idx'}), 400

    loader = get_loader()

    try:
        frame_data = loader.get_frame_data(int(frame_idx))
    except Exception as exc:
        return jsonify({'status': 'error', 'message': str(exc)}), 400

    marker_points, marker_indices_used = extract_marker_points(frame_data, marker_indices, return_indices=True)
    if marker_points.shape[0] < ICP_MIN_INLIERS:
        return jsonify({'status': 'error', 'message': 'Not enough prosthesis markers for ICP'}), 400

    R_init = np.asarray(pnp_result.get('rotation'), dtype=np.float64)
    t_init = np.asarray(pnp_result.get('translation'), dtype=np.float64).reshape(3)
    if DEBUG_VERBOSE:
        ang_init = _rotation_angle_deg(R_init)
        tnorm_init = float(np.linalg.norm(t_init))
        print(f"[ICP] init transform: angle={ang_init:.2f}deg t_norm={tnorm_init:.2f}mm markers={marker_points.shape[0]}")

    baseline_rmse = None

    try:
        mesh_vertices = get_prosthesis_mesh_vertices()
        mesh_tree = cKDTree(mesh_vertices)
        dist_list = []
        for idx, marker in enumerate(marker_points):
            marker_local = R_init.T @ (marker - t_init)
            dist, _ = mesh_tree.query(marker_local, k=1)
            marker_id = marker_indices_used[idx] if idx < len(marker_indices_used) else None
            dist_list.append((marker_id, dist))
        if dist_list:
            avg_dist = sum(d for _, d in dist_list) / len(dist_list)
            max_dist = max(dist for _, dist in dist_list)
            print(
                f"[ICP] PnP distances: mean={avg_dist:.3f}mm max={max_dist:.3f}mm "
                f"count={len(dist_list)}"
            )
            if DEBUG_VERBOSE:
                above_thr = sum(1 for _, d in dist_list if d > ICP_THRESHOLD)
                print(f"[ICP] PnP distances above {ICP_THRESHOLD}mm: {above_thr}/{len(dist_list)}")
        for midx, dist in dist_list[:10]:
            print(f"[ICP] marker_idx={midx} dist_to_mesh={dist:.3f}mm")
    except Exception as exc:
        print(f"[ICP] distance pre-check failed: {exc}")

    try:
        R_refined, t_refined, stats = run_icp(marker_points, R_init, t_init, None)
    except ValueError as exc:
        # ICP失败，回退到PnP结果
        result = {
            'rotation': R_init.tolist(),
            'translation': t_init.tolist(),
            'rmse': None,
            'num_inliers': int(marker_points.shape[0]),
            'iterations': 0,
            'used_icp': False,
            'reason': str(exc),
            'frame_idx': int(frame_idx)
        }
        return jsonify({'status': 'ok', 'data': result})
    except Exception as exc:
        return jsonify({'status': 'error', 'message': f'ICP failed: {exc}'}), 500

    icp_rmse = stats['rmse']
    used_icp = True
    if icp_rmse is None:
        R_result = R_init
        t_result = t_init
        # 保留 stats['num_inliers'] / iterations 如实
        stats['iterations'] = 0
        used_icp = False
        print(f"[ICP] Fallback to PnP result: icp_rmse=None")
    else:
        R_result = R_refined
        t_result = t_refined
        if DEBUG_VERBOSE:
            ang_ref = _rotation_angle_deg(R_result)
            tnorm_ref = float(np.linalg.norm(t_result))
            print(f"[ICP] refined: rmse={icp_rmse:.3f} angle={ang_ref:.2f}deg t_norm={tnorm_ref:.2f}mm iterations={stats['iterations']}")

    result = {
        'rotation': R_result.tolist(),
        'translation': t_result.tolist(),
        'rmse': stats['rmse'],
        'num_inliers': stats['num_inliers'],
        'iterations': stats['iterations'],
        'used_icp': used_icp,
        'baseline_rmse': None,
        'frame_idx': int(frame_idx)
    }

    return jsonify({'status': 'ok', 'data': result})

@app.route('/api/global_registration', methods=['POST'])
def start_global_registration():
    try:
        payload = request.get_json(force=True)
    except Exception as exc:
        return jsonify({'status': 'error', 'message': f'Invalid JSON: {exc}'}), 400

    icp_result = payload.get('icp_result')
    if icp_result is None:
        return jsonify({'status': 'error', 'message': 'Missing icp_result'}), 400

    marker_indices = payload.get('prosthesis_marker_indices', [])
    print(f"[GlobalTrack] job start: frames {payload.get('start_frame')}->{payload.get('end_frame')}, markers={len(marker_indices)}")

    job_id = str(uuid.uuid4())
    with GLOBAL_JOBS_LOCK:
        GLOBAL_JOBS[job_id] = {
            'status': 'pending',
            'progress': 0,
            'total': abs(int(payload.get('end_frame', 0)) - int(payload.get('start_frame', 0))) + 1,
            'message': 'Queued',
            'result': None,
            'error': None
        }

    thread = threading.Thread(target=_run_global_registration_job, args=(job_id, payload), daemon=True)
    thread.start()

    return jsonify({
        'status': 'ok',
        'job_id': job_id
    })


@app.route('/api/global_registration/status', methods=['GET'])
def global_registration_status():
    job_id = request.args.get('job_id')
    if not job_id:
        return jsonify({'status': 'error', 'message': 'job_id is required'}), 400

    with GLOBAL_JOBS_LOCK:
        job = GLOBAL_JOBS.get(job_id)
        if not job:
            return jsonify({'status': 'error', 'message': 'Job not found'}), 404
        return jsonify({
            'status': 'ok',
            'data': {
                'state': job['status'],
                'progress': job['progress'],
                'total': job['total'],
                'message': job['message'],
                'error': job['error']
            }
        })


@app.route('/api/global_registration/result', methods=['GET'])
def global_registration_result():
    job_id = request.args.get('job_id')
    if not job_id:
        return jsonify({'status': 'error', 'message': 'job_id is required'}), 400

    with GLOBAL_JOBS_LOCK:
        job = GLOBAL_JOBS.get(job_id)
        if not job:
            return jsonify({'status': 'error', 'message': 'Job not found'}), 404
        if job['status'] != 'completed':
            return jsonify({'status': 'error', 'message': 'Job not completed yet'}), 400
        return jsonify({'status': 'ok', 'data': job['result']})


def solve_rigid_transform(source_points: np.ndarray, target_points: np.ndarray):
    """
    计算刚性变换（3D-3D）: target ≈ R * source + t

    Args:
        source_points: (N, 3) mesh点
        target_points: (N, 3) marker点

    Returns:
        rotation: 3x3矩阵
        translation: 3元素向量
        residuals: 每个点的误差
    """
    if source_points.shape != target_points.shape:
        raise ValueError('Source and target points must have the same shape')

    if source_points.shape[0] < 3:
        raise ValueError('At least 3 correspondences are required')

    src_centroid = np.mean(source_points, axis=0)
    tgt_centroid = np.mean(target_points, axis=0)

    src_centered = source_points - src_centroid
    tgt_centered = target_points - tgt_centroid

    H = src_centered.T @ tgt_centered
    U, _, Vt = np.linalg.svd(H)
    R = Vt.T @ U.T

    if np.linalg.det(R) < 0:
        Vt[-1, :] *= -1
        R = Vt.T @ U.T

    t = tgt_centroid - R @ src_centroid

    transformed = (R @ source_points.T).T + t
    residuals = np.linalg.norm(transformed - target_points, axis=1)

    return R, t, residuals


def extract_marker_points(frame_data: dict, marker_indices, return_indices=False):
    markers = frame_data.get('markers_3d', [])
    points = []
    used_indices = []

    if not marker_indices:
        result = np.empty((0, 3), dtype=np.float64)
        return (result, used_indices) if return_indices else result

    for idx in marker_indices:
        if 0 <= idx < len(markers):
            marker = markers[idx]
            if marker is not None:
                points.append(marker)
                used_indices.append(idx)
    if not points:
        result = np.empty((0, 3), dtype=np.float64)
        return (result, used_indices) if return_indices else result
    result = np.asarray(points, dtype=np.float64)
    return (result, used_indices) if return_indices else result


def parse_correspondence_pairs(correspondences):
    pairs = []
    if not isinstance(correspondences, list):
        return pairs
    for corr in correspondences:
        mesh_point = corr.get('mesh_point_3d')
        marker_point = corr.get('marker_3d')
        if mesh_point is None or marker_point is None:
            continue
        if len(mesh_point) != 3 or len(marker_point) != 3:
            continue
        pairs.append((
            np.asarray(mesh_point, dtype=np.float64),
            np.asarray(marker_point, dtype=np.float64)
        ))
    return pairs


def compute_pair_rmse(pairs, R, t):
    if not pairs:
        return None
    residuals = []
    R = np.asarray(R, dtype=np.float64)
    t = np.asarray(t, dtype=np.float64).reshape(3)
    for mesh_pt, marker_pt in pairs:
        pred = R @ mesh_pt + t
        residuals.append(np.linalg.norm(pred - marker_pt))
    if not residuals:
        return None
    residuals = np.asarray(residuals, dtype=np.float64)
    return float(np.sqrt(np.mean(residuals ** 2)))


def get_prosthesis_mesh_vertices():
    global _mesh_vertices
    if _mesh_vertices is not None:
        return _mesh_vertices

    if not PROSTHESIS_STL_PATH.exists():
        raise FileNotFoundError(f'STL file not found: {PROSTHESIS_STL_PATH}')

    dtype = np.dtype([
        ('normal', '<f4', 3),
        ('v0', '<f4', 3),
        ('v1', '<f4', 3),
        ('v2', '<f4', 3),
        ('attr', '<u2', 1)
    ])

    with open(PROSTHESIS_STL_PATH, 'rb') as f:
        f.seek(80)
        tri_count = int.from_bytes(f.read(4), byteorder='little')
        data = np.fromfile(f, dtype=dtype, count=tri_count)

    vertices = np.vstack((data['v0'], data['v1'], data['v2'])).astype(np.float64)

    # 统一转换为毫米
    vertices_mm = vertices * PROSTHESIS_STL_TO_MM

    _mesh_vertices = vertices_mm
    print(f"✓ STL mesh loaded: path={PROSTHESIS_STL_PATH} scale_to_mm={PROSTHESIS_STL_TO_MM} vertices={len(_mesh_vertices)}")
    if DEBUG_VERBOSE:
        try:
            bbox = _bbox_np(_mesh_vertices)
            print(f"[Mesh] bbox(mm): min={bbox['min']} max={bbox['max']}")
        except Exception:
            pass
    return _mesh_vertices


def run_icp(marker_points: np.ndarray,
            R_init: np.ndarray,
            t_init: np.ndarray,
            correspondence_pairs=None,
            max_iterations: int = ICP_MAX_ITER,
            threshold: float = ICP_THRESHOLD,
            min_inliers: int = ICP_MIN_INLIERS):

    mesh_vertices = get_prosthesis_mesh_vertices()
    mesh_tree = cKDTree(mesh_vertices)
    print(
        f"[ICP] start marker_count={marker_points.shape[0]} max_iter={max_iterations} "
        f"threshold={threshold} min_inliers={min_inliers}"
    )
    R_curr = R_init.copy()
    t_curr = t_init.copy()

    correspondence_pairs = correspondence_pairs or []

    last_rmse = None
    last_inliers = 0
    iterations = 0
    threshold_used = threshold

    for iteration in range(max_iterations):
        attempt = 0
        dynamic_threshold = threshold
        while True:
            src_points = []
            tgt_points = []

            if correspondence_pairs:
                src_points.append(np.asarray([pair[0] for pair in correspondence_pairs], dtype=np.float64))
                tgt_points.append(np.asarray([pair[1] for pair in correspondence_pairs], dtype=np.float64))

            if marker_points.size > 0:
                matched_src = []
                matched_tgt = []
                for marker in marker_points:
                    marker_local = R_curr.T @ (marker - t_curr)
                    dist, idx = mesh_tree.query(marker_local, k=1)
                    mesh_local = mesh_vertices[idx]
                    mesh_world = R_curr @ mesh_local + t_curr
                    if np.linalg.norm(mesh_world - marker) <= dynamic_threshold:
                        matched_src.append(mesh_local)
                        matched_tgt.append(marker)

                if matched_src:
                    src_points.append(np.asarray(matched_src, dtype=np.float64))
                    tgt_points.append(np.asarray(matched_tgt, dtype=np.float64))

            if not src_points:
                attempt += 1
                if attempt >= 3:
                    raise ValueError('ICP failed: no valid correspondences')
                dynamic_threshold *= 1.5
                continue

            src_points_stack = np.vstack(src_points)
            tgt_points_stack = np.vstack(tgt_points)

            if src_points_stack.shape[0] < min_inliers:
                attempt += 1
                if attempt >= 3:
                    raise ValueError('ICP failed: insufficient inliers')
                dynamic_threshold *= 1.5
                continue

            src_points = src_points_stack
            tgt_points = tgt_points_stack
            threshold_used = dynamic_threshold
            print(
                f"[ICP] iter={iteration} attempt={attempt} threshold={dynamic_threshold:.2f} "
                f"matches={src_points.shape[0]}"
            )
            break

        R_delta, t_delta, residuals = solve_rigid_transform(src_points, tgt_points)
        # 直接使用当前迭代估计值作为新的刚体变换
        R_curr = R_delta
        t_curr = t_delta

        last_rmse = float(np.sqrt(np.mean(residuals ** 2))) if residuals.size > 0 else 0.0
        last_inliers = int(src_points.shape[0])
        iterations = iteration + 1
        print(
            f"[ICP] iter={iteration} rmse={last_rmse:.3f} inliers={last_inliers} "
            f"threshold_used={threshold_used:.2f}"
        )

        if residuals.size > 0 and np.max(residuals) < 1e-3:
            break

        if np.linalg.norm(t_delta) < 1e-4 and np.linalg.norm(R_delta - np.eye(3)) < 1e-4:
            break

    stats = {
        'rmse': last_rmse,
        'num_inliers': last_inliers,
        'iterations': iterations,
        'threshold_used': threshold_used
    }
    print(f"[ICP] finish rmse={last_rmse} iterations={iterations}")
    return R_curr, t_curr, stats


# ========== Debug endpoints ==========
@app.route('/api/debug/mesh_info', methods=['GET'])
def debug_mesh_info():
    try:
        verts = get_prosthesis_mesh_vertices()
        bbox = _bbox_np(verts)
        return jsonify({
            'status': 'ok',
            'data': {
                'vertex_count': int(len(verts)),
                'bbox_mm': bbox
            }
        })
    except Exception as exc:
        return jsonify({'status': 'error', 'message': str(exc)}), 500


@app.route('/api/debug/frame_info', methods=['GET'])
def debug_frame_info():
    try:
        frame_idx = int(request.args.get('frame_idx'))
    except Exception:
        return jsonify({'status': 'error', 'message': 'frame_idx is required'}), 400
    try:
        loader = get_loader()
        frame_data = loader.get_frame_data(int(frame_idx))
        markers = [m for m in (frame_data.get('markers_3d', []) or []) if m is not None]
        visible = len(markers)
        bbox = _bbox_np(np.asarray(markers, dtype=np.float64)) if markers else None
        sample = markers[0] if visible > 0 else None
        return jsonify({'status': 'ok', 'data': {
            'frame_idx': frame_idx,
            'visible_markers': visible,
            'bbox_mm': bbox,
            'sample_marker': sample
        }})
    except Exception as exc:
        return jsonify({'status': 'error', 'message': str(exc)}), 500


@app.route('/api/debug/check_mesh_point', methods=['POST'])
def debug_check_mesh_point():
    try:
        payload = request.get_json(force=True) or {}
    except Exception as exc:
        return jsonify({'status': 'error', 'message': f'Invalid JSON: {exc}'}), 400

    points = payload.get('points')
    if points is None:
        single = payload.get('mesh_point_3d')
        if single is None:
            return jsonify({'status': 'error', 'message': 'Provide "points" or "mesh_point_3d"'}), 400
        points = [single]

    try:
        verts = get_prosthesis_mesh_vertices()
        tree = cKDTree(verts)
        out = []
        for i, p in enumerate(points):
            if not isinstance(p, (list, tuple)) or len(p) != 3:
                out.append({'index': i, 'error': 'invalid point'})
                continue
            q = np.asarray([float(p[0]), float(p[1]), float(p[2])], dtype=np.float64)
            dist, idx = tree.query(q, k=1)
            nearest = verts[int(idx)].tolist()
            # 简单bbox检查
            bbox = _bbox_np(verts)
            inside_bbox = False
            try:
                inside_bbox = all(bbox['min'][j] - 1e-6 <= q[j] <= bbox['max'][j] + 1e-6 for j in range(3))
            except Exception:
                pass
            out.append({
                'index': i,
                'input': q.tolist(),
                'nearest_distance_mm': float(dist),
                'nearest_vertex_index': int(idx),
                'nearest_vertex_mm': nearest,
                'inside_mesh_bbox': bool(inside_bbox)
            })
        return jsonify({'status': 'ok', 'data': out})
    except Exception as exc:
        return jsonify({'status': 'error', 'message': str(exc)}), 500


def _update_job(job_id, **kwargs):
    with GLOBAL_JOBS_LOCK:
        job = GLOBAL_JOBS.get(job_id)
        if not job:
            return
        job.update(kwargs)


def _run_global_registration_job(job_id, payload):
    loader = get_loader()
    try:
        icp_result = payload.get('icp_result')
        start_frame = int(payload.get('start_frame', 0))
        end_frame = int(payload.get('end_frame', start_frame))
        initial_frame = int(payload.get('initial_frame', start_frame))
        marker_indices = payload.get('prosthesis_marker_indices', [])

        if start_frame == end_frame:
            end_frame = start_frame

        step = 1 if end_frame >= start_frame else -1

        R_curr = np.asarray(icp_result.get('rotation'), dtype=np.float64)
        t_curr = np.asarray(icp_result.get('translation'), dtype=np.float64).reshape(3)

        transforms = []
        total_frames = abs(end_frame - start_frame) + 1
        processed = 0

        _update_job(job_id, status='running', message='Processing frames', total=total_frames, progress=0)

        for frame in range(start_frame, end_frame + step, step):
            frame_data = loader.get_frame_data(frame)
            marker_points = extract_marker_points(frame_data, marker_indices)

            try:
                marker_count = int(marker_points.shape[0])
            except Exception:
                marker_count = 0

            sample = marker_points[0].tolist() if marker_count > 0 else None
            print(
                f"[GlobalTrack] frame={frame} markers={marker_count} valid={marker_count >= ICP_MIN_INLIERS} "
                f"sample={sample}"
            )

            stats = {'rmse': None, 'num_inliers': int(marker_points.shape[0]), 'iterations': 0}

            if marker_points.shape[0] >= ICP_MIN_INLIERS:
                try:
                    R_curr, t_curr, stats = run_icp(
                        marker_points,
                        R_curr,
                        t_curr,
                        None,
                        max_iterations=GLOBAL_TRACK_MAX_ITER,
                        threshold=ICP_THRESHOLD * 3.0
                    )
                except Exception as exc:
                    print(f"[GlobalTrack] ICP exception frame={frame}: {exc}")
                    stats['rmse'] = None

            transforms.append({
                'frame_idx': frame,
                'rotation': R_curr.tolist(),
                'translation': t_curr.tolist(),
                'rmse': stats['rmse'],
                'num_inliers': stats['num_inliers'],
                'iterations': stats['iterations']
            })

            updated = bool(stats.get('iterations', 0)) and marker_points.shape[0] >= ICP_MIN_INLIERS
            print(
                f"[GlobalTrack] frame={frame} used_icp={updated} "
                f"rmse={stats['rmse']}"
            )
            if DEBUG_VERBOSE and stats['rmse'] is not None:
                ang = _rotation_angle_deg(np.asarray(R_curr))
                tnorm = float(np.linalg.norm(np.asarray(t_curr)))
                print(f"[GlobalTrack] transform: angle={ang:.2f}deg t_norm={tnorm:.2f}mm")

            processed += 1
            if processed % 10 == 0 or processed == total_frames:
                _update_job(job_id, progress=processed, message=f'Processed {processed}/{total_frames}')

        result = {
            'start_frame': start_frame,
            'end_frame': end_frame,
            'transforms': transforms,
            'total_frames': total_frames,
            'processed_frames': processed,
            'initial_frame': initial_frame
        }

        _update_job(job_id, status='completed', result=result, progress=total_frames, message='Completed')

    except Exception as exc:
        _update_job(job_id, status='failed', error=str(exc), message='Failed')


if __name__ == '__main__':
    print("=" * 60)
    print("统一标注工具 - API服务器")
    print("=" * 60)
    print("")
    print("启动服务器...")
    print("地址: http://localhost:8082")
    print("")
    print("按 Ctrl+C 停止服务器")
    print("=" * 60)
    print("")

    app.run(host='0.0.0.0', port=8082, debug=True)
