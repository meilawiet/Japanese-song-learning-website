// 跟读设置只保存在当前设备。是否开启、当前遍数与倒计时不随重启恢复。
const KEY = 'uta-study-repeat-v1'
// 原快捷项 [2, 3, 4, 5, 10]、[0, 1, 2, 3, 5] 的末项改为自定义。
// 旧版保存的 10 遍、5 秒仍能按自定义数值还原。
export const REPEAT_COUNTS = [2, 3, 4, 5]
export const REPEAT_GAPS = [0, 1, 2, 3]

// 次数只取整数，停顿精确到 0.1 秒。界面和本机偏好共用边界。
function validRepeatValue(key, value) {
  if (!Number.isFinite(value)) return false
  if (key === 'count') return Number.isInteger(value) && value >= 2 && value <= 99
  return key === 'gap' && value >= 0 && value <= 60 && Number.isInteger(value * 10)
}

export function parseRepeatInput(key, text) {
  // 空输入不能被 Number('') 隐式转换为零。兼容中文全角数字和小数逗号。
  // 部分中文输入法把硬件键盘的小数点提交成句号，旧版只兼容 replace(',', '.')。
  const source = String(text ?? '').normalize('NFKC').trim().replace(/[,。]/g, '.')
  const syntax = key === 'count' ? /^\d+$/ : /^(?:\d+|\d*\.\d)$/
  const value = Number(source)
  return syntax.test(source) && validRepeatValue(key, value) ? value : null
}

export function normalizeRepeat(value) {
  return {
    // 旧版仅允许 REPEAT_COUNTS / REPEAT_GAPS 中的值。
    count: validRepeatValue('count', value?.count) ? value.count : 3,
    gap: validRepeatValue('gap', value?.gap) ? value.gap : 2,
  }
}

export function readRepeat() {
  try { return normalizeRepeat(JSON.parse(localStorage.getItem(KEY))) }
  catch { return normalizeRepeat() }
}

export function saveRepeat(value) {
  try { localStorage.setItem(KEY, JSON.stringify(normalizeRepeat(value))) }
  catch { /* 存储已满时仍可在本次练习中使用。 */ }
}
