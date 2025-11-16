/**
 * 工具函数
 */

// 格式化帧号（补零）
function formatFrameNumber(frameIndex, totalFrames) {
    const digits = totalFrames.toString().length;
    return frameIndex.toString().padStart(digits, '0');
}

// 格式化时间（秒 → mm:ss.ms）
function formatTime(seconds) {
    const minutes = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 100);
    return `${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(2, '0')}`;
}

// 计算两点距离
function distance3D(p1, p2) {
    const dx = p1[0] - p2[0];
    const dy = p1[1] - p2[1];
    const dz = p1[2] - p2[2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// 计算点集的中心
function computeCentroid(points) {
    if (!points || points.length === 0) return null;

    const sum = points.reduce((acc, p) => {
        return [acc[0] + p[0], acc[1] + p[1], acc[2] + p[2]];
    }, [0, 0, 0]);

    return [
        sum[0] / points.length,
        sum[1] / points.length,
        sum[2] / points.length
    ];
}

// 深拷贝对象
function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
}

// 防抖函数
function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

// 节流函数
function throttle(func, limit) {
    let inThrottle;
    return function(...args) {
        if (!inThrottle) {
            func.apply(this, args);
            inThrottle = true;
            setTimeout(() => inThrottle = false, limit);
        }
    };
}

// 下载JSON文件
function downloadJSON(data, filename) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

// 显示通知
function showNotification(message, type = 'info', duration = 3000) {
    // TODO: 实现通知系统
    console.log(`[${type.toUpperCase()}] ${message}`);
}

// 显示错误
function showError(message) {
    showNotification(message, 'error');
    alert(`错误: ${message}`);
}

// 显示成功
function showSuccess(message) {
    showNotification(message, 'success');
}

// 确认对话框
// 注释掉：此函数会覆盖原生 window.confirm 导致无限递归
// 请直接使用 window.confirm(message) 代替
// function confirm(message) {
//     return window.confirm(message);
// }

// 颜色转换：hex → RGB
function hexToRgb(hex) {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16)
    } : null;
}

// 颜色转换：RGB → hex
function rgbToHex(r, g, b) {
    return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}
