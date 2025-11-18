/**
 * 统一标注工具 - 配置文件
 *
 * 定义：
 * - H36M 17个joints配置
 * - Skeleton连接拓扑
 * - 颜色方案
 * - API端点
 */

// ============================================================================
// H36M Joint 配置
// ============================================================================

const JOINT_CONFIG = [
    {id: 0, name: 'Pelvis', required_markers: 0, auto_generated: true, description: '自动计算：(L_Hip + R_Hip) / 2'},
    {id: 1, name: 'R_Hip', required_markers: 2, auto_generated: false, description: '右髋'},
    {id: 2, name: 'R_Knee', required_markers: 2, auto_generated: false, description: '右膝'},
    {id: 3, name: 'R_Ankle', required_markers: 2, auto_generated: false, can_miss: true, description: '右踝（可缺失）'},
    {id: 4, name: 'L_Hip', required_markers: 2, auto_generated: false, description: '左髋'},
    {id: 5, name: 'L_Knee', required_markers: 2, auto_generated: false, description: '左膝'},
    {id: 6, name: 'L_Ankle', required_markers: 2, auto_generated: false, can_miss: true, description: '左踝（可缺失）'},
    {id: 7, name: 'Spine', required_markers: 2, auto_generated: false, description: '脊柱'},
    {id: 8, name: 'Thorax', required_markers: 2, auto_generated: false, description: '胸部'},
    {id: 9, name: 'Neck', required_markers: 2, auto_generated: false, description: '颈部'},
    {id: 10, name: 'Head', required_markers: 4, auto_generated: false, description: '头部'},
    {id: 11, name: 'L_Shoulder', required_markers: 3, auto_generated: false, description: '左肩'},
    {id: 12, name: 'L_Elbow', required_markers: 3, auto_generated: false, description: '左肘'},
    {id: 13, name: 'L_Wrist', required_markers: 2, auto_generated: false, description: '左腕'},
    {id: 14, name: 'R_Shoulder', required_markers: 3, auto_generated: false, description: '右肩'},
    {id: 15, name: 'R_Elbow', required_markers: 3, auto_generated: false, description: '右肘'},
    {id: 16, name: 'R_Wrist', required_markers: 2, auto_generated: false, description: '右腕'}
];

// ============================================================================
// Skeleton 拓扑（H36M Kinematic Tree）
// ============================================================================

const SKELETON_CONNECTIONS = [
    // 脊柱链
    [0, 7],   // Pelvis → Spine
    [7, 8],   // Spine → Thorax
    [8, 9],   // Thorax → Neck
    [9, 10],  // Neck → Head

    // 左臂
    [8, 11],  // Thorax → L_Shoulder
    [11, 12], // L_Shoulder → L_Elbow
    [12, 13], // L_Elbow → L_Wrist

    // 右臂
    [8, 14],  // Thorax → R_Shoulder
    [14, 15], // R_Shoulder → R_Elbow
    [15, 16], // R_Elbow → R_Wrist

    // 左腿
    [0, 4],   // Pelvis → L_Hip
    [4, 5],   // L_Hip → L_Knee
    [5, 6],   // L_Knee → L_Ankle

    // 右腿
    [0, 1],   // Pelvis → R_Hip
    [1, 2],   // R_Hip → R_Knee
    [2, 3]    // R_Knee → R_Ankle
];

// ============================================================================
// 颜色方案
// ============================================================================

// Joint颜色（17个高对比度颜色）
const JOINT_COLORS = {
    0: '#808080',  // Pelvis - 灰色（自动生成）
    1: '#FF0000',  // R_Hip - 红色
    2: '#FF4500',  // R_Knee - 橙红
    3: '#FF8C00',  // R_Ankle - 深橙
    4: '#00FF00',  // L_Hip - 绿色
    5: '#00FF7F',  // L_Knee - 春绿
    6: '#00FA9A',  // L_Ankle - 中春绿
    7: '#0000FF',  // Spine - 蓝色
    8: '#4169E1',  // Thorax - 皇家蓝
    9: '#1E90FF',  // Neck - 道奇蓝
    10: '#00BFFF', // Head - 深天蓝
    11: '#FF00FF', // L_Shoulder - 品红
    12: '#DA70D6', // L_Elbow - 兰花紫
    13: '#BA55D3', // L_Wrist - 中兰花紫
    14: '#FFFF00', // R_Shoulder - 黄色
    15: '#FFD700', // R_Elbow - 金色
    16: '#FFA500'  // R_Wrist - 橙色
};

// Marker颜色
const UNLABELED_MARKER_COLOR = '#1E90FF'; // 未标注markers（默认蓝色，分配后变为joint颜色）
const SELECTED_MARKER_HIGHLIGHT_COLOR = '#FFFF00'; // 选中marker高亮

// Skeleton颜色
const SKELETON_COMPLETE_COLOR = '#00FF00'; // 完成的skeleton连接 - 绿色
const SKELETON_LINE_WIDTH = 2; // px

// Joint中心点
const JOINT_CENTER_RADIUS = 5; // px（完成的joint）
const JOINT_CENTER_COLOR = '#00FF00'; // 绿色

// 假肢mesh颜色
const MESH_COLOR = 0xff6b00; // 橙色
const MESH_OPACITY = 0.7;
const MESH_CORRESPONDENCE_POINT_COLOR = 0xff0000; // 红色（对应点）

// Mesh坐标单位到毫米(mm)的比例
// - 如果STL几何单位是米(m)，请设为 1000
// - 如果STL几何单位已经是毫米(mm)，请设为 1
const MESH_TO_MM = 1.0;

// ============================================================================
// 视图参数
// ============================================================================

const VIEW_3D = {
    FOV: 60,
    NEAR: 1,
    FAR: 10000,
    CAMERA_INITIAL_POS: [500, 500, 1000],
    MARKER_RADIUS: 2,
    MARKER_SEGMENTS: 8
};

const VIEW_2D = {
    MARKER_RADIUS: 3,
    MARKER_LINE_WIDTH: 1
};

const VIEW_MESH = {
    MARKER_RADIUS: 2,
    CORRESPONDENCE_POINT_RADIUS: 3
};

// ============================================================================
// 数据路径配置
// ============================================================================

const DATA_PATHS = {
    // Mocap CSV
    MOCAP_CSV: '/Volumes/FastACIS/csl_11_5/csl-11.11/data2/cam19/mocap.csv',

    // 视频/图像
    VIDEO: '/Volumes/FastACIS/csl_11_5/csl-11.11/data2/cam19/video.avi',
    IMAGE_DIR: '/Volumes/FastACIS/csl_11_5/csl-11.11/data2/cam19/frames', // 如果转换成图像

    // 相机标定
    INTRINSIC: '/Volumes/FastACIS/csl_11_5/csl-11.11/calibration/unified_intrinsic.json',
    EXTRINSIC: '/Volumes/FastACIS/csl_11_5/csl-11.11/calibration/primecolor.mcal',

    // 假肢STL（前端通过HTTP服务的相对路径）
    STL_MESH: 'assets/mesh/xiborgnu.STL',

    // 输出路径
    OUTPUT_JOINT_ANNOTATIONS: 'data/joint_annotations.json',
    OUTPUT_PROSTHESIS_CORRESPONDENCES: 'data/prosthesis_correspondences.json',
    OUTPUT_PROSTHESIS_TRANSFORMS: 'data/prosthesis_transforms.json',
    OUTPUT_SKELETON_DATA: 'data/skeleton_data.json'
};

// ============================================================================
// API配置
// ============================================================================

const API_CONFIG = {
    BASE_URL: 'http://localhost:8082',
    ENDPOINTS: {
        LOAD_MOCAP: '/api/load_mocap',
        GET_FRAME: '/api/get_frame',
        COMPUTE_PNP: '/api/compute_pnp',
        COMPUTE_ICP: '/api/compute_icp',
        GLOBAL_REGISTRATION: '/api/global_registration',
        GLOBAL_REGISTRATION_STATUS: '/api/global_registration/status',
        GLOBAL_REGISTRATION_RESULT: '/api/global_registration/result'
    },
    TIMEOUT: 30000 // 30s
};

// ============================================================================
// 配准参数
// ============================================================================

const REGISTRATION_CONFIG = {
    PNP: {
        MIN_CORRESPONDENCES: 3,
        MAX_REPROJECTION_ERROR: 10.0 // mm
    },
    ICP: {
        MAX_ITERATIONS: 50,
        INLIER_THRESHOLD: 20.0, // mm
        MIN_INLIERS: 3
    },
    TRACKING: {
        INLIER_THRESHOLD: 30.0, // mm
        MIN_MARKERS: 3
    }
};

// ============================================================================
// UI配置
// ============================================================================

const UI_CONFIG = {
    // 默认帧范围
    DEFAULT_FRAME_RANGE: [0, 5000],

    // 播放FPS
    DEFAULT_PLAYBACK_FPS: 30,
    MIN_FPS: 1,
    MAX_FPS: 60,

    // 自动保存间隔（ms）
    AUTO_SAVE_INTERVAL: 5000,

    // 选择工具
    SELECTION_TOOLS: {
        CLICK: 'click',
        RECTANGLE: 'rectangle'
    },

    // 模式
    MODES: {
        JOINT_ANNOTATION: 'JOINT_ANNOTATION',
        PROSTHESIS_REGISTRATION: 'PROSTHESIS_REGISTRATION'
    }
};

// ============================================================================
// 导出配置
// ============================================================================

// 便于在其他模块中使用
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        JOINT_CONFIG,
        SKELETON_CONNECTIONS,
        JOINT_COLORS,
        UNLABELED_MARKER_COLOR,
        SELECTED_MARKER_HIGHLIGHT_COLOR,
        SKELETON_COMPLETE_COLOR,
        SKELETON_LINE_WIDTH,
        JOINT_CENTER_RADIUS,
        JOINT_CENTER_COLOR,
        MESH_COLOR,
        MESH_OPACITY,
        MESH_CORRESPONDENCE_POINT_COLOR,
        VIEW_3D,
        VIEW_2D,
        VIEW_MESH,
        DATA_PATHS,
        API_CONFIG,
        REGISTRATION_CONFIG,
        UI_CONFIG,
        MESH_TO_MM
    };
}
