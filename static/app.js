const state = {
  session: { authenticated: false },
  projects: [],
  selectedProjectId: null,
  projectDetail: null,
  selectedRecordId: null,
  recordDetail: null,
  activeTab: "records",
};

const $ = (id) => document.getElementById(id);
const PASSWORD_STORAGE_KEY = "daily-admin-password";

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({ detail: "Request failed." }));
    throw new Error(payload.detail || "Request failed.");
  }
  return response.status === 204 ? null : response.json();
}

function formatValue(raw) {
  if (raw === null || raw === undefined || raw === "") return "";
  if (!String(raw).includes(".")) return String(raw);
  return String(raw).replace(/(\.\d*?[1-9])0+$/u, "$1").replace(/\.0+$/u, "");
}

function setView() {
  $("login-view").classList.toggle("hidden", state.session.authenticated);
  $("dashboard-view").classList.toggle("hidden", !state.session.authenticated);
  $("empty-state").classList.toggle("hidden", !!state.projectDetail);
  $("project-view").classList.toggle("hidden", !state.projectDetail);
}

function renderProjects() {
  const list = $("project-list");
  list.innerHTML = "";
  state.projects.forEach((project) => {
    const card = document.createElement("button");
    card.className = `project-card ${project.id === state.selectedProjectId ? "active" : ""}`;
    card.innerHTML = `<strong>${project.name}</strong><p class="muted">${project.description || "无描述"}</p>`;
    card.onclick = () => selectProject(project.id);
    list.appendChild(card);
  });
}

function renderProjectDetail() {
  if (!state.projectDetail) return;
  $("project-title").textContent = state.projectDetail.name;
  $("project-description-text").textContent = state.projectDetail.description || "无描述";
  renderVariables();
  renderRecords();
  renderFitSelectors();
  setView();
}

function renderVariables() {
  const list = $("variable-list");
  list.innerHTML = "";
  state.projectDetail.variables.forEach((variable) => {
    const item = document.createElement("div");
    item.className = "variable-item";
    item.innerHTML = `
      <div class="section-header">
        <div>
          <strong>${variable.name}</strong>
          <p class="muted">${variable.kind === "independent" ? "自变量" : "因变量"} · ${variable.value_type}</p>
        </div>
        <button type="button">改名</button>
      </div>
    `;
    item.querySelector("button").onclick = async () => {
      const next = window.prompt("输入新的变量名", variable.name);
      if (!next || next === variable.name) return;
      try {
        await api(`/api/projects/${state.projectDetail.id}/variables/${variable.id}`, {
          method: "PUT",
          body: JSON.stringify({ name: next }),
        });
        await refreshSelectedProject();
      } catch (error) {
        window.alert(error.message);
      }
    };
    list.appendChild(item);
  });
}

function renderRecords() {
  const list = $("record-list");
  list.innerHTML = "";
  state.projectDetail.records.forEach((record) => {
    const item = document.createElement("button");
    item.className = `record-item ${record.id === state.selectedRecordId ? "active" : ""}`;
    item.innerHTML = `<strong>${record.display_name}</strong><p class="muted">${record.updated_at}</p>`;
    item.onclick = () => selectRecord(record.id);
    list.appendChild(item);
  });
  renderRecordEditor();
}

function renderRecordEditor() {
  const editor = $("record-editor");
  if (!state.recordDetail) {
    editor.innerHTML = `<p class="muted">选择记录后开始编辑。</p>`;
    return;
  }

  const rows = state.recordDetail.values.map((value) => {
    const inputHtml = value.value_type === "bool"
      ? `<input type="checkbox" class="bool-toggle" data-variable-id="${value.variable_id}" ${value.value_text === "1" ? "checked" : ""} />`
      : `<input data-variable-id="${value.variable_id}" value="${value.display_value || ""}" placeholder="留空表示空值" />`;
    return `
      <div class="value-row">
        <strong>${value.name}</strong>
        <span class="badge">${value.kind === "independent" ? "自" : "因"} / ${value.value_type}</span>
        ${inputHtml}
        <button type="button" class="ghost clear-btn" data-variable-id="${value.variable_id}">清空</button>
      </div>
    `;
  }).join("");

  editor.innerHTML = `
    <div class="header">
      <input id="record-name-input" value="${state.recordDetail.display_name}" />
      <button id="rename-record-btn" type="button" class="ghost">更新名称</button>
    </div>
    <div class="value-grid">${rows}</div>
    <div class="section-header">
      <p class="muted">留空会保存为空值，BOOL 统一按 0/1 存储。</p>
      <button id="save-record-btn" type="button">保存记录</button>
    </div>
  `;

  $("rename-record-btn").onclick = renameRecord;
  $("save-record-btn").onclick = saveRecordValues;
  editor.querySelectorAll(".clear-btn").forEach((button) => {
    button.onclick = () => {
      const variableId = Number(button.dataset.variableId);
      const input = editor.querySelector(`[data-variable-id="${variableId}"]`);
      if (!input) return;
      if (input.type === "checkbox") input.checked = false;
      else input.value = "";
    };
  });
}

function colorForCorrelation(value) {
  if (value === null || Number.isNaN(value)) return "#a69c90";
  const ratio = Math.min(1, Math.abs(value));
  if (value >= 0) return `rgba(45, 143, 99, ${0.25 + ratio * 0.65})`;
  return `rgba(182, 69, 69, ${0.25 + ratio * 0.65})`;
}

function renderHeatmap(data) {
  const node = $("heatmap");
  if (!data.independents.length || !data.dependents.length) {
    node.innerHTML = `<p class="muted">至少需要一个自变量和一个因变量。</p>`;
    return;
  }
  const header = `<div class="heatmap-row"><div></div>${data.dependents.map((item) => `<div class="badge">${item.name}</div>`).join("")}</div>`;
  const rows = data.matrix.map((row) => {
    const cells = row.values.map((cell) => {
      const color = colorForCorrelation(cell.correlation);
      const label = cell.correlation === null ? "-" : cell.correlation.toFixed(3);
      return `<div class="heatmap-cell" style="background:${color}">${label}<br /><small>${cell.points_used} pts</small></div>`;
    }).join("");
    return `<div class="heatmap-row"><div class="badge">${row.x_variable.name}</div>${cells}</div>`;
  }).join("");
  node.innerHTML = `<div class="heatmap-grid">${header}${rows}</div>`;
}

function renderFitSelectors() {
  $("fit-x").innerHTML = state.projectDetail.variables
    .filter((item) => item.kind === "independent")
    .map((item) => `<option value="${item.id}">${item.name}</option>`)
    .join("");
  $("fit-y").innerHTML = state.projectDetail.variables
    .filter((item) => item.kind === "dependent")
    .map((item) => `<option value="${item.id}">${item.name}</option>`)
    .join("");
}

function renderChart(scatter, curve) {
  const svg = $("fit-chart");
  const points = [...scatter, ...curve];
  if (!points.length) {
    svg.innerHTML = "";
    return;
  }
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const pad = 20;
  const scaleX = (value) => pad + ((value - minX) / (maxX - minX || 1)) * (420 - pad * 2);
  const scaleY = (value) => 260 - pad - ((value - minY) / (maxY - minY || 1)) * (260 - pad * 2);
  const curvePath = curve
    .map((point, index) => `${index === 0 ? "M" : "L"} ${scaleX(point.x).toFixed(2)} ${scaleY(point.y).toFixed(2)}`)
    .join(" ");
  const scatterNodes = scatter
    .map((point) => `<circle cx="${scaleX(point.x)}" cy="${scaleY(point.y)}" r="4.5" fill="#c95c2b" />`)
    .join("");
  svg.innerHTML = `
    <line x1="${pad}" y1="${260 - pad}" x2="${420 - pad}" y2="${260 - pad}" stroke="#8e8378" />
    <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${260 - pad}" stroke="#8e8378" />
    <path d="${curvePath}" fill="none" stroke="#2d8f63" stroke-width="3" />
    ${scatterNodes}
  `;
}

async function refreshSelectedProject() {
  if (!state.selectedProjectId) return;
  state.projectDetail = await api(`/api/projects/${state.selectedProjectId}`);
  if (state.recordDetail) {
    const stillExists = state.projectDetail.records.find((item) => item.id === state.selectedRecordId);
    if (!stillExists) {
      state.selectedRecordId = null;
      state.recordDetail = null;
    }
  }
  renderProjectDetail();
  await loadCorrelation();
}

async function loadProjects() {
  state.projects = await api("/api/projects");
  renderProjects();
}

async function selectProject(projectId) {
  state.selectedProjectId = projectId;
  state.selectedRecordId = null;
  state.recordDetail = null;
  await refreshSelectedProject();
  renderProjects();
}

async function selectRecord(recordId) {
  state.selectedRecordId = recordId;
  state.recordDetail = await api(`/api/projects/${state.selectedProjectId}/records/${recordId}`);
  renderRecords();
}

async function loadCorrelation() {
  if (!state.selectedProjectId) return;
  try {
    const data = await api(`/api/projects/${state.selectedProjectId}/insights/correlation`);
    renderHeatmap(data);
  } catch (error) {
    $("heatmap").innerHTML = `<p class="error">${error.message}</p>`;
  }
}

async function renameRecord() {
  const displayName = $("record-name-input").value.trim();
  if (!displayName) return;
  try {
    state.recordDetail = await api(`/api/projects/${state.selectedProjectId}/records/${state.selectedRecordId}`, {
      method: "PUT",
      body: JSON.stringify({ display_name: displayName }),
    });
    await refreshSelectedProject();
    renderRecordEditor();
  } catch (error) {
    window.alert(error.message);
  }
}

async function saveRecordValues() {
  const payload = state.recordDetail.values.map((value) => {
    const input = document.querySelector(`[data-variable-id="${value.variable_id}"]`);
    if (!input) return { variable_id: value.variable_id, is_null: true };
    if (value.value_type === "bool") {
      return { variable_id: value.variable_id, value_text: input.checked ? "1" : "0", is_null: false };
    }
    const raw = input.value.trim();
    return { variable_id: value.variable_id, value_text: raw, is_null: raw === "" };
  });
  try {
    state.recordDetail = await api(`/api/projects/${state.selectedProjectId}/records/${state.selectedRecordId}/values`, {
      method: "PUT",
      body: JSON.stringify({ values: payload }),
    });
    await refreshSelectedProject();
    state.recordDetail = await api(`/api/projects/${state.selectedProjectId}/records/${state.selectedRecordId}`);
    renderRecordEditor();
    await loadCorrelation();
  } catch (error) {
    window.alert(error.message);
  }
}

async function createProject(event) {
  event.preventDefault();
  try {
    const project = await api("/api/projects", {
      method: "POST",
      body: JSON.stringify({
        name: $("project-name").value.trim(),
        description: $("project-description").value.trim(),
      }),
    });
    $("project-form").reset();
    await loadProjects();
    await selectProject(project.id);
  } catch (error) {
    window.alert(error.message);
  }
}

async function createVariable(event) {
  event.preventDefault();
  try {
    await api(`/api/projects/${state.selectedProjectId}/variables`, {
      method: "POST",
      body: JSON.stringify({
        name: $("variable-name").value.trim(),
        kind: $("variable-kind").value,
        value_type: $("variable-type").value,
      }),
    });
    $("variable-form").reset();
    $("variable-kind").value = "independent";
    $("variable-type").value = "float";
    await refreshSelectedProject();
    if (state.selectedRecordId) {
      state.recordDetail = await api(`/api/projects/${state.selectedProjectId}/records/${state.selectedRecordId}`);
      renderRecordEditor();
    }
  } catch (error) {
    window.alert(error.message);
  }
}

async function createRecord() {
  try {
    const record = await api(`/api/projects/${state.selectedProjectId}/records`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    await refreshSelectedProject();
    await selectRecord(record.id);
  } catch (error) {
    window.alert(error.message);
  }
}

async function submitFit(event) {
  event.preventDefault();
  const xVariableId = $("fit-x").value;
  const yVariableId = $("fit-y").value;
  if (!xVariableId || !yVariableId) return;
  const predictX = $("predict-x").value.trim();
  const query = new URLSearchParams({
    x_variable_id: xVariableId,
    y_variable_id: yVariableId,
    model: $("fit-model").value,
  });
  if (predictX !== "") query.set("predict_x", predictX);
  try {
    const result = await api(`/api/projects/${state.selectedProjectId}/insights/fit?${query.toString()}`);
    $("fit-result").innerHTML = `
      <p><strong>公式：</strong>${result.formula}</p>
      <p><strong>R²：</strong>${result.r2.toFixed(4)}</p>
      <p><strong>有效样本：</strong>${result.points_used}</p>
      <p><strong>预测值：</strong>${result.predicted_y === null ? "未提供 X" : formatValue(result.predicted_y)}</p>
    `;
    renderChart(result.scatter, result.curve);
  } catch (error) {
    $("fit-result").innerHTML = `<p class="error">${error.message}</p>`;
    $("fit-chart").innerHTML = "";
  }
}

async function login(event) {
  event.preventDefault();
  $("login-error").textContent = "";
  try {
    await loginWithPassword($("password-input").value, $("remember-password").checked);
    $("login-form").reset();
    $("remember-password").checked = true;
    await bootstrap();
  } catch (error) {
    $("login-error").textContent = error.message;
  }
}

async function logout() {
  await api("/api/logout", { method: "POST" });
  state.session.authenticated = false;
  state.projects = [];
  state.selectedProjectId = null;
  state.projectDetail = null;
  state.selectedRecordId = null;
  state.recordDetail = null;
  setView();
}

async function loginWithPassword(password, rememberPassword = true) {
  await api("/api/login", {
    method: "POST",
    body: JSON.stringify({ password }),
  });
  if (rememberPassword) {
    localStorage.setItem(PASSWORD_STORAGE_KEY, password);
  } else {
    localStorage.removeItem(PASSWORD_STORAGE_KEY);
  }
}

function bindTabs() {
  document.querySelectorAll(".tab").forEach((button) => {
    button.onclick = () => {
      state.activeTab = button.dataset.tab;
      document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab === button));
      $("records-tab").classList.toggle("hidden", state.activeTab !== "records");
      $("insights-tab").classList.toggle("hidden", state.activeTab !== "insights");
      if (state.activeTab === "insights") loadCorrelation();
    };
  });
}

async function bootstrap() {
  state.session = await api("/api/session");
  if (!state.session.authenticated) {
    const savedPassword = localStorage.getItem(PASSWORD_STORAGE_KEY);
    if (savedPassword) {
      try {
        await loginWithPassword(savedPassword, true);
        state.session = await api("/api/session");
      } catch {
        localStorage.removeItem(PASSWORD_STORAGE_KEY);
      }
    }
  }
  setView();
  if (state.session.authenticated) {
    await loadProjects();
    if (state.projects.length && !state.selectedProjectId) {
      await selectProject(state.projects[0].id);
    }
  }
}

$("login-form").addEventListener("submit", login);
$("project-form").addEventListener("submit", createProject);
$("variable-form").addEventListener("submit", createVariable);
$("fit-form").addEventListener("submit", submitFit);
$("new-record-btn").addEventListener("click", createRecord);
$("logout-btn").addEventListener("click", logout);

bindTabs();
bootstrap();
