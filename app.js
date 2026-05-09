/* ═══ 日程助手 PWA ═══ */

// ===== 存储 =====
const STORAGE_KEY = 'schedule_data';

function loadAll() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch(e) {}
  return { schedules: [], settings: { aiProvider: 'gemini', deepseekApiKey: '', aliyunApiKey: '', geminiApiKey: '', defaultReminderMinutes: 60 } };
}

function saveAll() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(appData));
}

const appData = loadAll();

function getSchedules() { return appData.schedules || []; }
function setSchedules(list) { appData.schedules = list; saveAll(); renderAll(); }
function getSettings() { return appData.settings || {}; }
function setSettings(s) { appData.settings = s; saveAll(); }

// ===== 状态 =====
let allSchedules = getSchedules();
let currentDetectedSchedule = null;
let currentPage = 'home';
let calendarViewDate = new Date();
let calendarHolidays = {};
let selectedCalendarDate = null;
let pendingImageBase64 = null;

const MONTH_NAMES = ['一月','二月','三月','四月','五月','六月','七月','八月','九月','十月','十一月','十二月'];
const WEEKDAY_NAMES = ['日','一','二','三','四','五','六'];

// ===== 初始化 =====
document.addEventListener('DOMContentLoaded', () => {
  setupNav();
  setupHomeActions();
  setupManualForm();
  setupScheduleForm();
  setupImportInput();
  setupProviderToggle();
  loadSettings();
  renderAll();
  updateBadge();
  setDefaultDate();
  registerSW();
});

function registerSW() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

function setDefaultDate() {
  const today = new Date().toISOString().slice(0,10);
  ['mDate','fDate'].forEach(id => {
    const el = document.getElementById(id);
    if (el && !el.value) el.value = today;
  });
}

// ===== 导航 =====
function setupNav() {
  document.getElementById('navTabs').addEventListener('click', e => {
    const tab = e.target.closest('.nav-tab');
    if (!tab) return;
    const page = tab.dataset.page;
    switchPage(page);
  });
}

window.switchPage = function(page) {
  currentPage = page;
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
  document.getElementById(`page-${page}`).classList.add('active');
  const tab = document.querySelector(`.nav-tab[data-page="${page}"]`);
  if (tab) tab.classList.add('active');
  if (page === 'home' || page === 'schedules') renderAll();
  if (page === 'calendar') initCalendar();
};

// ===== 首页操作 =====
function setupHomeActions() {
  document.getElementById('uploadArea').onclick = () => document.getElementById('fileInput').click();
  document.getElementById('cameraBtn').onclick = () => {
    const input = document.getElementById('cameraInput');
    input.click();
  };
  document.getElementById('albumBtn').onclick = () => document.getElementById('fileInput').click();
  document.getElementById('manualAddBtn').onclick = () => toggleManualForm();

  document.getElementById('fileInput').onchange = handleFileUpload;
  document.getElementById('cameraInput').onchange = handleFileUpload;
}

function handleFileUpload(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (e) => {
    pendingImageBase64 = e.target.result.split(',')[1];
    showLoadingStatus('🤔 AI正在分析图片中的日程信息…');
    hidePreview();
    try {
      const info = await analyzeImage(pendingImageBase64);
      showPreview(info);
    } catch (err) {
      hideLoadingStatus();
      showErrorStatus(err.message);
    }
  };
  reader.readAsDataURL(file);
  event.target.value = '';
}

// ===== 手动添加表单 =====
function toggleManualForm() {
  const panel = document.getElementById('manualPanel');
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  if (panel.style.display === 'block') {
    document.getElementById('manualPanel').scrollIntoView({ behavior: 'smooth' });
  }
}

window.hideManualForm = function() {
  document.getElementById('manualPanel').style.display = 'none';
};

function setupManualForm() {
  document.getElementById('manualForm').onsubmit = (e) => {
    e.preventDefault();
    const schedule = {
      title: document.getElementById('mTitle').value.trim(),
      date: document.getElementById('mDate').value,
      time: document.getElementById('mAllDay').checked ? null : document.getElementById('mTime').value,
      location: document.getElementById('mLocation').value.trim(),
      person: document.getElementById('mPerson').value.trim(),
      description: '',
      reminderMinutes: parseInt(document.getElementById('mReminder').value),
      allDay: document.getElementById('mAllDay').checked,
      id: Date.now().toString(36) + Math.random().toString(36).slice(2,6),
      createdAt: new Date().toISOString(),
      notified: false,
    };
    if (!schedule.title || !schedule.date) { showToast('请填写事项和日期'); return; }
    allSchedules.push(schedule);
    setSchedules(allSchedules);
    hideManualForm();
    document.getElementById('mTitle').value = '';
    document.getElementById('mLocation').value = '';
    document.getElementById('mPerson').value = '';
    showToast('✅ 日程已添加！');
  };

  document.getElementById('mAllDay').onchange = () => {
    document.getElementById('mTimeGroup').style.display = document.getElementById('mAllDay').checked ? 'none' : 'block';
  };
}

// ===== AI 识别 =====
function makeSysPrompt() {
  const today = new Date().toISOString().slice(0,10);
  const year = new Date().getFullYear();
  return `你是一个日程识别助手。分析用户提供的图片，提取其中的日程信息。

请从内容中识别出：
1. **时间**：具体日期和时间。如果年份未明确说明，使用当前年份${year}年。如果只有相对时间如"下周三"，请以今天（${today}）为基准计算出具体日期。**你收到的今天是${today}，以此为基准计算相对时间。**
2. **地点**：活动地点（如果有）
3. **会见人/主办方**：如果截图中明确提到了与某人会面、见某人、或活动由某组织/某人主办，请提取出来。没有则为空字符串。
4. **事项**：要做什么
5. **提醒提前量**：建议提前多久提醒（分钟数）。一般会议提前30分钟，重要约见提前60分钟，普通聚会提前30分钟。
6. **是否全天活动**：如果只有日期没有具体时间，视为全天活动

以JSON格式输出，不要输出其他内容，直接输出JSON：
{
  "title": "事项标题（简短）",
  "date": "YYYY-MM-DD",
  "time": "HH:mm（24小时制，全天活动则为null）",
  "location": "地点（如果没有则为空字符串）",
  "person": "会见人/主办方（如：张先生、李总/XX公司，没有则为空字符串）",
  "description": "详细描述",
  "reminderMinutes": 30,
  "allDay": false
}`;
}

async function callAI(provider, apiKey, base64) {
  const prompt = makeSysPrompt();

  if (provider === 'gemini') {
    const body = JSON.stringify({
      contents: [{ parts: [
        { text: `你是一个日程识别助手。分析这张图片，提取日程信息，以JSON格式输出。\n\n${prompt}` },
        { inline_data: { mime_type: 'image/jpeg', data: base64 } }
      ]}]
    });
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body
    });
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!text) throw new Error('Gemini 未能识别出日程信息');
    return text;
  }

  if (provider === 'deepseek') {
    const body = JSON.stringify({
      model: 'deepseek-chat',
      messages: [
        { role: 'system', content: prompt },
        { role: 'user', content: [{ type: 'text', text: '分析这张图片中的日程信息：' }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } }] }
      ],
      max_tokens: 1024, temperature: 0.1,
    });
    const res = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` }, body
    });
    const data = await res.json();
    return data.choices?.[0]?.message?.content || '';
  }

  if (provider === 'aliyun') {
    const body = JSON.stringify({
      model: 'qwen-vl-plus',
      messages: [
        { role: 'system', content: prompt },
        { role: 'user', content: [{ type: 'text', text: '分析这张图片中的日程信息：' }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } }] }
      ],
      max_tokens: 1024, temperature: 0.1,
    });
    const res = await fetch('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` }, body
    });
    const data = await res.json();
    return data.choices?.[0]?.message?.content || '';
  }

  throw new Error('不支持的AI提供商');
}

function extractJSON(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI未能识别出有效日程信息');
  const obj = JSON.parse(m[0]);
  // 补全字段
  return {
    title: obj.title || '未命名日程',
    date: obj.date || '',
    time: obj.time || null,
    location: obj.location || '',
    person: obj.person || '',
    description: obj.description || '',
    reminderMinutes: obj.reminderMinutes || getSettings().defaultReminderMinutes || 30,
    allDay: obj.allDay || false,
  };
}

async function analyzeImage(base64) {
  const s = getSettings();
  const provider = s.aiProvider || 'gemini';
  const keyMap = { gemini: 'geminiApiKey', deepseek: 'deepseekApiKey', aliyun: 'aliyunApiKey' };
  const apiKey = s[keyMap[provider]];
  if (!apiKey) throw new Error('请在设置中配置 ' + { gemini: 'Gemini', deepseek: 'DeepSeek', aliyun: '阿里云' }[provider] + ' API Key');

  const raw = await callAI(provider, apiKey, base64);
  return extractJSON(raw);
}

// ===== 预览/确认 =====
function showPreview(info) {
  currentDetectedSchedule = info;
  hideStatus();
  document.getElementById('fTitle').value = info.title || '';
  document.getElementById('fDate').value = info.date || '';
  document.getElementById('fTime').value = info.time || '';
  document.getElementById('fLocation').value = info.location || '';
  document.getElementById('fPerson').value = info.person || '';
  document.getElementById('fDescription').value = info.description || '';
  document.getElementById('fReminder').value = info.reminderMinutes || 30;
  document.getElementById('fAllDay').checked = info.allDay || false;
  document.getElementById('fTimeGroup').style.display = info.allDay ? 'none' : 'block';
  document.getElementById('previewPanel').style.display = 'block';
  document.getElementById('previewPanel').scrollIntoView({ behavior: 'smooth' });
}

window.hidePreview = function() {
  document.getElementById('previewPanel').style.display = 'none';
  currentDetectedSchedule = null;
};

window.retryAnalyze = function() {
  hidePreview();
  hideStatus();
  showToast('请重新选择图片');
};

function setupScheduleForm() {
  document.getElementById('scheduleForm').onsubmit = (e) => {
    e.preventDefault();
    const schedule = {
      title: document.getElementById('fTitle').value.trim(),
      date: document.getElementById('fDate').value,
      time: document.getElementById('fAllDay').checked ? null : document.getElementById('fTime').value,
      location: document.getElementById('fLocation').value.trim(),
      person: document.getElementById('fPerson').value.trim(),
      description: document.getElementById('fDescription').value.trim(),
      reminderMinutes: parseInt(document.getElementById('fReminder').value),
      allDay: document.getElementById('fAllDay').checked,
      id: Date.now().toString(36) + Math.random().toString(36).slice(2,6),
      createdAt: new Date().toISOString(),
      notified: false,
    };
    if (!schedule.title || !schedule.date) { showToast('请填写事项和日期'); return; }
    allSchedules.push(schedule);
    setSchedules(allSchedules);
    hidePreview();
    showToast('✅ 日程已添加！');
  };

  document.getElementById('fAllDay').onchange = () => {
    document.getElementById('fTimeGroup').style.display = document.getElementById('fAllDay').checked ? 'none' : 'block';
  };
}

// ===== 渲染 =====
function renderAll() {
  allSchedules = getSchedules();
  renderUpcoming();
  renderRecent();
  renderAllSchedules();
  updateBadge();
  setupLongPressDelete('upcomingList');
  setupLongPressDelete('recentList');
  setupLongPressDelete('allScheduleList');
}

function sortByTime(arr) {
  return [...arr].sort((a, b) => {
    const da = new Date(`${a.date}T${a.time || '00:00'}`);
    const db = new Date(`${b.date}T${b.time || '00:00'}`);
    return da - db;
  });
}

function renderUpcoming() {
  const now = new Date();
  const upcoming = allSchedules
    .map(s => ({ ...s, eventDate: new Date(`${s.date}T${s.time || '00:00'}`) }))
    .filter(s => s.eventDate >= now)
    .sort((a, b) => a.eventDate - b.eventDate)
    .slice(0, 5);
  const el = document.getElementById('upcomingList');
  document.getElementById('upcomingCount').textContent = upcoming.length;
  if (!upcoming.length) { el.innerHTML = '<div class="empty-hint">✅ 当前没有待办日程</div>'; return; }
  el.innerHTML = upcoming.map(s => renderTableRow(s, true)).join('');
}

function renderRecent() {
  const now = new Date();
  const future = allSchedules
    .map(s => ({ ...s, eventDate: new Date(`${s.date}T${s.time || '00:00'}`) }))
    .filter(s => s.eventDate >= now);
  const sorted = sortByTime(future).slice(0, 10);
  const el = document.getElementById('recentList');
  if (!sorted.length) { el.innerHTML = '<div class="empty-hint">暂无日程，拍照试试吧 📸</div>'; return; }
  el.innerHTML = sorted.map(s => renderTableRow(s)).join('');
}

function renderTableRow(s, showBadge = false) {
  const now = new Date();
  const d = new Date(`${s.date}T${s.time || '00:00'}`);
  const isPast = d < now;
  const timeStr = s.allDay ? '全天' : s.time;
  const dateStr = formatDateDisplay(s.date);
  return `
    <div class="table-row ${isPast ? 'past' : ''}" data-id="${s.id}">
      <div class="table-time">
        ${s.allDay ? `<span class="date-only">${dateStr}</span><span class="time-only">全天</span>`
          : `<span class="date-only">${dateStr}</span><span class="time-only">${timeStr}</span>`}
        ${showBadge ? '<span class="tag tag-upcoming">即将</span>' : ''}
      </div>
      <div class="table-person">${s.person ? `<span class="person-name">${s.person}</span>` : `<span class="person-name muted">—</span>`}
        <div class="table-title">${s.title}</div></div>
      <div class="table-location">${s.location || '—'}</div>
      <div class="table-desc">${s.description || '—'}${!isPast ? `<div class="table-reminder-hint">⏰${formatReminder(s.reminderMinutes)}前提醒</div>` : ''}</div>
      <div class="table-actions">
        <button class="btn-icon" onclick="deleteSchedule('${s.id}')" title="删除">🗑</button>
      </div>
    </div>
  `;
}

function renderAllSchedules() {
  const sorted = sortByTime(allSchedules);
  const el = document.getElementById('allScheduleList');
  const header = el.querySelector('.table-header');
  if (!sorted.length) {
    el.innerHTML = header ? header.outerHTML : '';
    el.insertAdjacentHTML('beforeend', '<div class="empty-hint">暂无日程</div>');
    return;
  }
  el.innerHTML = (header ? header.outerHTML : '') + sorted.map(s => renderTableRow(s)).join('');
}

function updateBadge() {
  const now = new Date();
  const count = allSchedules.filter(s => {
    const d = s.allDay ? new Date(`${s.date}T23:59:59`) : new Date(`${s.date}T${s.time || '23:59'}`);
    return d >= now;
  }).length;
  document.getElementById('upcomingCount').textContent = count;
}

// 长按删除（手机端）
function setupLongPressDelete(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;
  let timer = null;
  const onStart = (e) => {
    const row = e.target.closest('.table-row');
    if (!row) return;
    const id = row.dataset.id;
    if (!id) return;
    timer = setTimeout(() => {
      timer = null;
      if (confirm('确定删除此日程？')) {
        allSchedules = allSchedules.filter(x => x.id !== id);
        setSchedules(allSchedules);
      }
    }, 600);
  };
  const onEnd = () => { if (timer) { clearTimeout(timer); timer = null; } };
  container.addEventListener('touchstart', onStart, { passive: true });
  container.addEventListener('touchend', onEnd);
  container.addEventListener('touchmove', onEnd);
}

window.deleteSchedule = function(id) {
  if (confirm('确定删除此日程？')) {
    allSchedules = allSchedules.filter(x => x.id !== id);
    setSchedules(allSchedules);
  }
};

// ===== 导出/导入 =====
window.exportSchedules = function() {
  const data = JSON.stringify(allSchedules, null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `schedules-${new Date().toISOString().slice(0,10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('✅ 已导出');
};

function setupImportInput() {
  document.getElementById('importInput').onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = JSON.parse(evt.target.result);
        if (Array.isArray(data)) {
          data.forEach(s => {
            s.id = Date.now().toString(36) + Math.random().toString(36).slice(2,6);
            s.createdAt = new Date().toISOString();
            s.notified = false;
            allSchedules.push(s);
          });
          setSchedules(allSchedules);
          showToast(`✅ 已导入 ${data.length} 条日程`);
        }
      } catch(e) { showToast('❌ 文件格式错误'); }
    };
    reader.readAsText(file);
    e.target.value = '';
  };
}

// ===== 设置 =====
function setupProviderToggle() {
  document.getElementById('fAiProvider').onchange = toggleProviderFields;
}

function toggleProviderFields() {
  const p = document.getElementById('fAiProvider').value;
  document.getElementById('deepseekField').style.display = p === 'deepseek' ? 'block' : 'none';
  document.getElementById('aliyunField').style.display = p === 'aliyun' ? 'block' : 'none';
  document.getElementById('geminiField').style.display = p === 'gemini' ? 'block' : 'none';
}

function loadSettings() {
  const s = getSettings();
  document.getElementById('fAiProvider').value = s.aiProvider || 'gemini';
  document.getElementById('fDeepseekKey').value = s.deepseekApiKey || '';
  document.getElementById('fAliyunKey').value = s.aliyunApiKey || '';
  document.getElementById('fGeminiKey').value = s.geminiApiKey || '';
  document.getElementById('fDefaultReminder').value = s.defaultReminderMinutes || 60;
  toggleProviderFields();
}

window.saveSettings = function() {
  setSettings({
    aiProvider: document.getElementById('fAiProvider').value,
    deepseekApiKey: document.getElementById('fDeepseekKey').value.trim(),
    aliyunApiKey: document.getElementById('fAliyunKey').value.trim(),
    geminiApiKey: document.getElementById('fGeminiKey').value.trim(),
    defaultReminderMinutes: parseInt(document.getElementById('fDefaultReminder').value),
  });
  const hint = document.getElementById('savedHint');
  hint.style.display = 'inline';
  setTimeout(() => { hint.style.display = 'none'; }, 2000);
};

window.clearAllData = function() {
  if (confirm('确定清除所有日程数据？操作不可撤销！')) {
    localStorage.removeItem(STORAGE_KEY);
    allSchedules = [];
    renderAll();
    showToast('✅ 已清除所有数据');
  }
};

// ===== 日历 =====
window.initCalendar = async function() {
  const y = calendarViewDate.getFullYear();
  try {
    const res = await fetch(`https://timor.tech/api/holiday/year/${y}`);
    const data = await res.json();
    calendarHolidays = {};
    if (data.code === 0 && data.holiday) {
      Object.entries(data.holiday).forEach(([date, info]) => {
        if (info.name || info.holiday) {
          calendarHolidays[date] = { date, name: info.name || '', isHoliday: !!info.holiday, isRest: info.rest || false };
        }
      });
    }
    // 也缓存前后年份
    for (const yr of [y-1, y+1]) {
      try {
        const r2 = await fetch(`https://timor.tech/api/holiday/year/${yr}`);
        const d2 = await r2.json();
        if (d2.code === 0 && d2.holiday) {
          Object.entries(d2.holiday).forEach(([date, info]) => {
            if (info.name || info.holiday) calendarHolidays[date] = { date, name: info.name || '', isHoliday: !!info.holiday, isRest: info.rest || false };
          });
        }
      } catch(e) {}
    }
  } catch (e) {
    console.error('获取节假日失败:', e);
  }
  renderCalendarMonth();
  renderHolidayList();
  selectCalendarDate(new Date().toISOString().slice(0,10));
};

window.changeMonth = function(delta) {
  calendarViewDate.setMonth(calendarViewDate.getMonth() + delta);
  renderCalendarMonth();
  renderHolidayList();
};

window.goToday = function() {
  const now = new Date();
  calendarViewDate = new Date(now.getFullYear(), now.getMonth(), 1);
  renderCalendarMonth();
  renderHolidayList();
  selectCalendarDate(now.toISOString().slice(0,10));
};

function isToday(dateStr) {
  return dateStr === new Date().toISOString().slice(0,10);
}

function getScheduleCountForDate(dateStr) {
  return allSchedules.filter(s => s.date === dateStr).length;
}

function renderCalendarMonth() {
  const y = calendarViewDate.getFullYear();
  const m = calendarViewDate.getMonth();
  document.getElementById('calendarMonthTitle').textContent = `${y}年 ${MONTH_NAMES[m]}`;
  const firstDay = new Date(y, m, 1).getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  let html = '<div class="cal-weekdays">';
  WEEKDAY_NAMES.forEach((n, i) => {
    html += `<div class="cal-weekday ${i === 0 || i === 6 ? 'cal-weekend' : ''}">${n}</div>`;
  });
  html += '</div><div class="cal-days">';
  for (let i = 0; i < firstDay; i++) html += '<div class="cal-day cal-day-empty"></div>';
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const holiday = calendarHolidays[dateStr];
    const today = isToday(dateStr);
    const scheduleCount = getScheduleCountForDate(dateStr);
    const selected = selectedCalendarDate === dateStr;
    let classes = 'cal-day';
    if (today) classes += ' cal-today';
    if (selected) classes += ' cal-selected';
    if (holiday) {
      if (holiday.isHoliday && !holiday.isRest) classes += ' cal-rest';
      else if (!holiday.isHoliday && holiday.isRest) classes += ' cal-rest';
      else if (holiday.isRest) classes += ' cal-workday';
    } else {
      const dow = (firstDay + d - 1) % 7;
      if (dow === 0 || dow === 6) classes += ' cal-weekend-day';
    }
    let dayContent = `<span class="cal-day-num">${d}</span>`;
    if (holiday && holiday.name) dayContent += `<span class="cal-holiday-tag">${holiday.name.replace(/节$/,'')}</span>`;
    if (scheduleCount > 0) dayContent += `<span class="cal-dot"></span>`;
    html += `<div class="${classes}" onclick="selectCalendarDate('${dateStr}')">${dayContent}</div>`;
  }
  html += '</div>';
  document.getElementById('calendarGrid').innerHTML = html;
}

window.selectCalendarDate = function(dateStr) {
  selectedCalendarDate = dateStr;
  renderCalendarMonth();
  const daySchedules = allSchedules.filter(s => s.date === dateStr);
  const el = document.getElementById('dayScheduleList');
  const parts = dateStr.split('-');
  const displayDate = `${parts[1]}月${parts[2]}日`;
  if (daySchedules.length === 0) {
    el.innerHTML = `<div class="empty-hint">${displayDate} 暂无日程安排</div>`;
    return;
  }
  el.innerHTML = daySchedules.map(s => {
    const timeStr = s.allDay ? '全天' : s.time;
    return `<div class="day-schedule-item">
      <div class="ds-time">${timeStr}</div>
      <div class="ds-body">
        <div class="ds-title">${s.title}</div>
        ${s.person ? `<div class="ds-meta">👤 ${s.person}</div>` : ''}
        ${s.location ? `<div class="ds-meta">📍 ${s.location}</div>` : ''}
        ${s.description ? `<div class="ds-meta ds-desc">${s.description}</div>` : ''}
      </div>
      <button class="btn-icon" onclick="deleteSchedule('${s.id}')" title="删除">🗑</button>
    </div>`;
  }).join('');
};

function renderHolidayList() {
  const y = calendarViewDate.getFullYear();
  const m = String(calendarViewDate.getMonth() + 1).padStart(2, '0');
  const prefix = `${y}-${m}`;
  const monthHolidays = Object.values(calendarHolidays).filter(h => h.date.startsWith(prefix) && h.name && h.isHoliday);
  const seen = new Set();
  const unique = [];
  monthHolidays.forEach(h => { if (!seen.has(h.name)) { seen.add(h.name); unique.push(h); } });
  const el = document.getElementById('holidayList');
  if (unique.length === 0) { el.innerHTML = '<div class="empty-hint">本月无法定节假日</div>'; return; }
  unique.sort((a, b) => a.date.localeCompare(b.date));
  el.innerHTML = unique.map(h => {
    const parts = h.date.split('-');
    return `<div class="holiday-item"><span class="holiday-date">${parts[1]}月${parts[2]}日</span><span class="holiday-name">${h.name}</span></div>`;
  }).join('');
}

// ===== UI 工具 =====
function showLoadingStatus(msg) {
  document.getElementById('statusPanel').style.display = 'block';
  document.getElementById('statusLoading').style.display = 'flex';
  document.getElementById('statusError').style.display = 'none';
  document.getElementById('statusMessage').textContent = msg || '处理中…';
}

function hideLoadingStatus() {
  document.getElementById('statusPanel').style.display = 'none';
}

function showErrorStatus(msg) {
  document.getElementById('statusPanel').style.display = 'block';
  document.getElementById('statusLoading').style.display = 'none';
  document.getElementById('statusError').style.display = 'block';
  document.getElementById('errorText').textContent = msg;
}

function hideStatus() {
  document.getElementById('statusPanel').style.display = 'none';
}

function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 3000);
}

function formatDateDisplay(dateStr) {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  return parts.length === 3 ? `${parts[1]}月${parts[2]}日` : dateStr;
}

function formatReminder(minutes) {
  if (minutes >= 10080) return `${minutes/10080} 周`;
  if (minutes >= 1440) return `${minutes/1440} 天`;
  if (minutes >= 120) return `${minutes/60} 小时`;
  if (minutes >= 60) return `1 小时`;
  return `${minutes} 分钟`;
}
