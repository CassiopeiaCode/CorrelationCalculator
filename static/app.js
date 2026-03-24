const state = {
  session: { authenticated: false },
  projects: [],
  projectTrash: [],
  projectItemTrash: { variables: [], records: [] },
  selectedProjectId: null,
  projectDetail: null,
  selectedRecordId: null,
  recordDetail: null,
  previewRecordDetail: null,
  activeTab: "variables",
  editingProject: false,
  recordSearch: "",
  recordNameDirty: false,
};

const dragState = {
  pointerId: null,
  item: null,
  handle: null,
  placeholder: null,
  ghost: null,
  offsetX: 0,
  offsetY: 0,
  startX: 0,
  startY: 0,
  moved: false,
};

const projectDragState = {
  pointerId: null,
  item: null,
  handle: null,
  placeholder: null,
  ghost: null,
  offsetX: 0,
  offsetY: 0,
  startX: 0,
  startY: 0,
  moved: false,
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
    const errorMessage = payload.detail || "Request failed.";
    console.error(`API Error [${path}]:`, errorMessage);
    throw new Error(errorMessage);
  }
  return response.status === 204 ? null : response.json();
}

function showToast(message, type = 'info') {
  const existing = document.querySelector('.toast-message');
  if (existing) existing.remove();
  
  const toast = document.createElement('div');
  toast.className = `toast-message toast-${type}`;
  toast.textContent = message;
  toast.style.cssText = `
    position: fixed;
    top: 20px;
    right: 20px;
    background: ${type === 'error' ? 'var(--red)' : 'var(--green)'};
    color: white;
    padding: 1rem 1.5rem;
    border-radius: 12px;
    box-shadow: 0 8px 24px rgba(0,0,0,0.2);
    z-index: 1000;
    animation: slideIn 0.3s ease-out;
    max-width: 300px;
  `;
  document.body.appendChild(toast);
  
  setTimeout(() => {
    toast.style.animation = 'slideOut 0.3s ease-out';
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

function formatValue(raw) {
  if (raw === null || raw === undefined || raw === "") return "";
  if (!String(raw).includes(".")) return String(raw);
  return String(raw).replace(/(\.\d*?[1-9])0+$/u, "$1").replace(/\.0+$/u, "");
}

function setView() {
  $("login-view").classList.toggle("hidden", state.session.authenticated);
  $("dashboard-view").classList.toggle("hidden", !state.session.authenticated);
  const inProject = !!state.projectDetail;
  document.querySelector(".layout").classList.toggle("project-mode", inProject);
  document.querySelector(".layout").classList.toggle("projects-only", state.session.authenticated && !inProject);
  $("sidebar").classList.toggle("hidden", inProject);
  $("content").classList.toggle("hidden", !inProject);
  $("content").classList.toggle("content-wide", inProject);
  $("empty-state").classList.toggle("hidden", inProject);
  $("project-view").classList.toggle("hidden", !inProject);
  $("back-to-projects-btn").classList.toggle("hidden", !inProject);
}

function renderProjects() {
  const list = $("project-list");
  list.innerHTML = "";
  state.projects.forEach((project) => {
    const card = document.createElement("div");
    card.className = `project-card ${project.id === state.selectedProjectId ? "active" : ""}`;
    card.dataset.projectId = String(project.id);
    card.innerHTML = `
      <div class="card-main">
        <strong>${project.name}</strong>
        <p class="muted">${project.description || "无描述"}</p>
      </div>
      <div class="card-actions">
        <button type="button" class="drag-handle project-drag-handle" aria-label="拖动课题排序">拖动</button>
        <button type="button" class="quiet-btn delete-project-btn">删除</button>
      </div>
    `;
    card.onclick = (event) => {
      if (event.target.closest(".card-actions")) return;
      selectProject(project.id);
    };
    card.querySelector(".delete-project-btn").onclick = () => deleteProject(project.id);
    list.appendChild(card);
  });
  bindProjectReordering();
  renderProjectTrash();
}

function renderProjectTrash() {
  const list = $("project-trash-list");
  list.innerHTML = "";
  state.projectTrash.forEach((project) => {
    const item = document.createElement("div");
    item.className = "trash-item";
    item.innerHTML = `
      <div class="card-main">
        <strong>${project.name}</strong>
        <p class="muted">${project.deleted_at || "已删除"}</p>
      </div>
      <div class="card-actions">
        <button type="button" class="quiet-btn">还原</button>
      </div>
    `;
    item.querySelector("button").onclick = () => restoreProject(project.id);
    list.appendChild(item);
  });
}

function renderProjectDetail() {
  if (!state.projectDetail) return;
  $("project-title").textContent = state.projectDetail.name;
  $("project-description-text").textContent = state.projectDetail.description || "无描述";
  $("edit-project-name").value = state.projectDetail.name;
  $("edit-project-description").value = state.projectDetail.description || "";
  $("project-edit-form").classList.toggle("hidden", !state.editingProject);
  $("project-description-text").classList.toggle("hidden", state.editingProject);
  $("edit-project-btn").textContent = state.editingProject ? "正在编辑" : "编辑课题信息";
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
    item.dataset.variableId = String(variable.id);
    item.innerHTML = `
      <div class="section-header">
        <div>
          <strong>${variable.name}</strong>
          <p class="muted">${variable.kind === "independent" ? "自变量" : "因变量"} · ${variable.value_type}</p>
        </div>
        <div class="variable-item-actions">
          <button type="button" class="drag-handle" aria-label="拖动排序">拖动</button>
          <button type="button" class="quiet-btn">改名</button>
          <button type="button" class="quiet-btn delete-variable-btn">删除</button>
        </div>
      </div>
    `;
    item.querySelector(".quiet-btn").onclick = async () => {
      const next = window.prompt("输入新的变量名", variable.name);
      if (!next || next === variable.name) return;
      try {
        const btn = item.querySelector(".quiet-btn");
        const originalText = btn.textContent;
        btn.textContent = "保存中...";
        btn.disabled = true;
        
        await api(`/api/projects/${state.projectDetail.id}/variables/${variable.id}`, {
          method: "PUT",
          body: JSON.stringify({ name: next }),
        });
        
        btn.textContent = originalText;
        btn.disabled = false;
        
        await refreshSelectedProject();
        showToast("变量名称已更新");
      } catch (error) {
        const btn = item.querySelector(".quiet-btn");
        btn.textContent = "重试";
        btn.disabled = false;
        showToast(error.message, 'error');
      }
    };
    item.querySelector(".delete-variable-btn").onclick = () => deleteVariable(variable.id);
    list.appendChild(item);
  });
  bindVariableReordering();
  renderVariableTrash();
}

function renderVariableTrash() {
  const list = $("variable-trash-list");
  list.innerHTML = "";
  state.projectItemTrash.variables.forEach((variable) => {
    const item = document.createElement("div");
    item.className = "trash-item";
    item.innerHTML = `
      <div class="card-main">
        <strong>${variable.name}</strong>
        <p class="muted">${variable.kind === "independent" ? "自变量" : "因变量"} · ${variable.value_type}</p>
      </div>
      <div class="card-actions">
        <button type="button" class="quiet-btn">还原</button>
      </div>
    `;
    item.querySelector("button").onclick = () => restoreVariable(variable.id);
    list.appendChild(item);
  });
}

function bindVariableReordering() {
  document.querySelectorAll(".variable-item .drag-handle").forEach((handle) => {
    handle.onpointerdown = startVariableDrag;
  });
}

function bindProjectReordering() {
  document.querySelectorAll(".project-card .project-drag-handle").forEach((handle) => {
    handle.onpointerdown = startProjectDrag;
  });
}

function startProjectDrag(event) {
  const item = event.currentTarget.closest(".project-card");
  if (!item) return;
  const rect = item.getBoundingClientRect();
  projectDragState.pointerId = event.pointerId;
  projectDragState.item = item;
  projectDragState.handle = event.currentTarget;
  projectDragState.offsetX = event.clientX - rect.left;
  projectDragState.offsetY = event.clientY - rect.top;
  projectDragState.startX = event.clientX;
  projectDragState.startY = event.clientY;
  projectDragState.moved = false;
  projectDragState.placeholder = createProjectPlaceholder(item, rect);
  item.after(projectDragState.placeholder);
  projectDragState.ghost = createProjectGhost(item, rect);
  updateProjectGhostPosition(event.clientX, event.clientY);
  event.currentTarget.setPointerCapture(event.pointerId);
  event.currentTarget.onpointermove = moveProjectDrag;
  event.currentTarget.onpointerup = endProjectDrag;
  event.currentTarget.onpointercancel = endProjectDrag;
  event.preventDefault();
}

function moveProjectDrag(event) {
  if (!projectDragState.item || projectDragState.pointerId !== event.pointerId) return;
  if (!projectDragState.moved) {
    const distance = Math.hypot(event.clientX - projectDragState.startX, event.clientY - projectDragState.startY);
    if (distance < 6) return;
    projectDragState.moved = true;
    projectDragState.item.classList.add("drag-origin");
    projectDragState.ghost.classList.add("active");
    projectDragState.placeholder.classList.add("active");
  }
  updateProjectGhostPosition(event.clientX, event.clientY);
  maybeAutoScrollVariables(event.clientY);
  const target = findClosestProjectTarget(event.clientX, event.clientY);
  if (!target) return;
  const beforeTarget = shouldPlaceBeforeTarget(target, event.clientX, event.clientY);
  const anchor = beforeTarget ? target : target.nextSibling;
  if (anchor !== projectDragState.placeholder) {
    $("project-list").insertBefore(projectDragState.placeholder, anchor);
  }
}

async function endProjectDrag(event) {
  if (!projectDragState.item || projectDragState.pointerId !== event.pointerId) return;
  event.currentTarget.releasePointerCapture(event.pointerId);
  event.currentTarget.onpointermove = null;
  event.currentTarget.onpointerup = null;
  event.currentTarget.onpointercancel = null;
  const moved = projectDragState.moved;
  const item = projectDragState.item;
  if (moved && projectDragState.placeholder) {
    projectDragState.placeholder.replaceWith(item);
  }
  item.classList.remove("drag-origin");
  projectDragState.ghost?.remove();
  projectDragState.placeholder?.remove();
  projectDragState.pointerId = null;
  projectDragState.item = null;
  projectDragState.handle = null;
  projectDragState.placeholder = null;
  projectDragState.ghost = null;
  projectDragState.moved = false;
  if (!moved) return;
  await persistProjectOrder();
}

function createProjectPlaceholder(item, rect) {
  const placeholder = document.createElement("div");
  placeholder.className = `${item.className} drag-placeholder`;
  placeholder.style.height = `${rect.height}px`;
  return placeholder;
}

function createProjectGhost(item, rect) {
  const ghost = item.cloneNode(true);
  ghost.classList.add("drag-ghost");
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  document.body.appendChild(ghost);
  return ghost;
}

function updateProjectGhostPosition(clientX, clientY) {
  if (!projectDragState.ghost) return;
  projectDragState.ghost.style.left = `${clientX - projectDragState.offsetX}px`;
  projectDragState.ghost.style.top = `${clientY - projectDragState.offsetY}px`;
}

function findClosestProjectTarget(clientX, clientY) {
  const items = Array.from(document.querySelectorAll("#project-list .project-card")).filter(
    (item) => item !== projectDragState.item && item !== projectDragState.placeholder
  );
  if (!items.length) return null;
  let closest = items[0];
  let minDistance = Number.POSITIVE_INFINITY;
  items.forEach((item) => {
    const rect = item.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const distance = Math.hypot(clientX - centerX, clientY - centerY);
    if (distance < minDistance) {
      minDistance = distance;
      closest = item;
    }
  });
  return closest;
}

async function persistProjectOrder() {
  const orderedIds = Array.from(document.querySelectorAll("#project-list .project-card")).map((item) =>
    Number(item.dataset.projectId)
  );
  try {
    await api("/api/projects/reorder", {
      method: "PUT",
      body: JSON.stringify({ project_ids: orderedIds }),
    });
    await loadProjects();
    showToast("课题顺序已更新");
  } catch (error) {
    showToast(error.message, "error");
    await loadProjects();
  }
}

function startVariableDrag(event) {
  const item = event.currentTarget.closest(".variable-item");
  if (!item) return;
  const rect = item.getBoundingClientRect();
  dragState.pointerId = event.pointerId;
  dragState.item = item;
  dragState.handle = event.currentTarget;
  dragState.offsetX = event.clientX - rect.left;
  dragState.offsetY = event.clientY - rect.top;
  dragState.startX = event.clientX;
  dragState.startY = event.clientY;
  dragState.moved = false;
  dragState.placeholder = createVariablePlaceholder(item, rect);
  item.after(dragState.placeholder);
  dragState.ghost = createVariableGhost(item, rect);
  updateVariableGhostPosition(event.clientX, event.clientY);
  event.currentTarget.setPointerCapture(event.pointerId);
  event.currentTarget.onpointermove = moveVariableDrag;
  event.currentTarget.onpointerup = endVariableDrag;
  event.currentTarget.onpointercancel = endVariableDrag;
  event.preventDefault();
}

function moveVariableDrag(event) {
  if (!dragState.item || dragState.pointerId !== event.pointerId) return;
  if (!dragState.moved) {
    const distance = Math.hypot(event.clientX - dragState.startX, event.clientY - dragState.startY);
    if (distance < 6) return;
    dragState.moved = true;
    dragState.item.classList.add("drag-origin");
    dragState.ghost.classList.add("active");
    dragState.placeholder.classList.add("active");
  }
  updateVariableGhostPosition(event.clientX, event.clientY);
  maybeAutoScrollVariables(event.clientY);
  const target = findClosestVariableTarget(event.clientX, event.clientY);
  if (!target || target === dragState.placeholder) return;
  const beforeTarget = shouldPlaceBeforeTarget(target, event.clientX, event.clientY);
  const anchor = beforeTarget ? target : target.nextSibling;
  if (anchor !== dragState.placeholder) {
    $("variable-list").insertBefore(dragState.placeholder, anchor);
  }
}

async function endVariableDrag(event) {
  if (!dragState.item || dragState.pointerId !== event.pointerId) return;
  event.currentTarget.releasePointerCapture(event.pointerId);
  event.currentTarget.onpointermove = null;
  event.currentTarget.onpointerup = null;
  event.currentTarget.onpointercancel = null;
  const moved = dragState.moved;
  const item = dragState.item;
  const placeholder = dragState.placeholder;
  if (moved && placeholder) {
    placeholder.replaceWith(item);
  }
  item.classList.remove("drag-origin");
  dragState.ghost?.remove();
  dragState.placeholder?.remove();
  dragState.pointerId = null;
  dragState.item = null;
  dragState.handle = null;
  dragState.placeholder = null;
  dragState.ghost = null;
  dragState.offsetX = 0;
  dragState.offsetY = 0;
  dragState.startX = 0;
  dragState.startY = 0;
  dragState.moved = false;
  if (!moved) return;
  await persistVariableOrder();
}

function createVariablePlaceholder(item, rect) {
  const placeholder = document.createElement("div");
  placeholder.className = `${item.className} drag-placeholder`;
  placeholder.style.height = `${rect.height}px`;
  return placeholder;
}

function createVariableGhost(item, rect) {
  const ghost = item.cloneNode(true);
  ghost.classList.add("drag-ghost");
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  document.body.appendChild(ghost);
  return ghost;
}

function updateVariableGhostPosition(clientX, clientY) {
  if (!dragState.ghost) return;
  dragState.ghost.style.left = `${clientX - dragState.offsetX}px`;
  dragState.ghost.style.top = `${clientY - dragState.offsetY}px`;
}

function findClosestVariableTarget(clientX, clientY) {
  const items = Array.from(document.querySelectorAll("#variable-list .variable-item")).filter(
    (item) => item !== dragState.item && item !== dragState.placeholder
  );
  if (!items.length) return null;
  let closest = items[0];
  let minDistance = Number.POSITIVE_INFINITY;
  items.forEach((item) => {
    const rect = item.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const distance = Math.hypot(clientX - centerX, clientY - centerY);
    if (distance < minDistance) {
      minDistance = distance;
      closest = item;
    }
  });
  return closest;
}

function shouldPlaceBeforeTarget(target, clientX, clientY) {
  const rect = target.getBoundingClientRect();
  const dx = clientX - (rect.left + rect.width / 2);
  const dy = clientY - (rect.top + rect.height / 2);
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0;
  return dy < 0;
}

function maybeAutoScrollVariables(clientY) {
  const scrollingElement = document.scrollingElement;
  if (!scrollingElement) return;
  const threshold = 100;
  if (clientY < threshold) {
    scrollingElement.scrollTop -= 18;
  } else if (window.innerHeight - clientY < threshold) {
    scrollingElement.scrollTop += 18;
  }
}

async function persistVariableOrder() {
  const orderedIds = Array.from(document.querySelectorAll("#variable-list .variable-item")).map((item) =>
    Number(item.dataset.variableId)
  );
  try {
    await api(`/api/projects/${state.selectedProjectId}/variables/reorder`, {
      method: "PUT",
      body: JSON.stringify({ variable_ids: orderedIds }),
    });
    await refreshSelectedProject();
    if (state.selectedRecordId) {
      state.recordDetail = await api(`/api/projects/${state.selectedProjectId}/records/${state.selectedRecordId}`);
      renderRecordEditor();
    }
    showToast("变量顺序已更新");
  } catch (error) {
    showToast(error.message, "error");
    await refreshSelectedProject();
  }
}

function renderRecords() {
  const list = $("record-list");
  list.innerHTML = "";
  const keyword = state.recordSearch.trim().toLowerCase();
  state.projectDetail.records
    .filter((record) => !keyword || `${record.display_name} ${record.updated_at}`.toLowerCase().includes(keyword))
    .forEach((record) => {
    const item = document.createElement("div");
    item.className = `record-item ${record.id === state.selectedRecordId ? "active" : ""}`;
    item.innerHTML = `
      <div class="card-main">
        <strong>${record.display_name}</strong>
        <p class="muted">${record.updated_at}</p>
        <span class="record-item-hint">打开记录</span>
      </div>
      <div class="card-actions">
        <button type="button" class="quiet-btn delete-record-btn">删除</button>
      </div>
    `;
    item.onclick = (event) => {
      if (event.target.closest(".card-actions")) return;
      selectRecord(record.id);
    };
    item.querySelector(".delete-record-btn").onclick = () => deleteRecord(record.id);
    list.appendChild(item);
    });
  renderRecordTrash();
  renderRecordEditor();
}

function renderRecordTrash() {
  const list = $("record-trash-list");
  list.innerHTML = "";
  state.projectItemTrash.records.forEach((record) => {
    const item = document.createElement("div");
    item.className = "trash-item";
    item.innerHTML = `
      <div class="card-main">
        <strong>${record.display_name}</strong>
        <p class="muted">${record.deleted_at || "已删除"}</p>
      </div>
      <div class="card-actions">
        <button type="button" class="quiet-btn">还原</button>
      </div>
    `;
    item.querySelector("button").onclick = () => restoreRecord(record.id);
    list.appendChild(item);
  });
}

function buildValueRow(value) {
    const inputHtml = value.value_type === "bool"
      ? `
        <div class="bool-segmented" data-variable-id="${value.variable_id}" data-value="${value.is_null ? "null" : value.value_text}">
          <button type="button" class="bool-chip ${!value.is_null && value.value_text === "1" ? "active" : ""}" data-bool-value="1">是</button>
          <button type="button" class="bool-chip ${!value.is_null && value.value_text === "0" ? "active" : ""}" data-bool-value="0">否</button>
          <button type="button" class="bool-chip ${value.is_null ? "active" : ""}" data-bool-value="null">无</button>
        </div>
      `
      : `
        <div class="float-input-wrap">
          <input class="numeric-input" type="text" inputmode="decimal" data-variable-id="${value.variable_id}" value="${value.display_value || ""}" placeholder="输入数值或算式，如 3+5/6" />
          <span class="value-state ${value.is_null ? "is-empty" : "is-filled"}">${value.is_null ? "空值" : "已填写"}</span>
        </div>
      `;
  return `
    <div class="value-row">
      <div class="value-meta">
        <strong>${value.name}</strong>
        <span class="badge">${value.kind === "independent" ? "自" : "因"} / ${value.value_type}</span>
      </div>
      ${inputHtml}
      <button type="button" class="quiet-btn clear-btn" data-variable-id="${value.variable_id}">清空</button>
    </div>
  `;
}

function renderPreviousRecordPreview() {
  if (!state.previewRecordDetail) return "";
  const values = state.previewRecordDetail.values
    .filter((item) => !item.is_null)
    .slice(0, 4)
    .map((item) => `<li><span>${item.name}</span><strong class="numeric-value">${item.display_value || item.value_text}</strong></li>`)
    .join("");
  if (!values) return "";
  return `
    <div class="preview-card">
      <p class="section-kicker">Previous</p>
      <strong>${state.previewRecordDetail.display_name}</strong>
      <ul class="preview-list">${values}</ul>
    </div>
  `;
}

function renderRecordEditor() {
  const editor = $("record-editor");
  if (!state.recordDetail) {
    editor.innerHTML = `<p class="muted">选择记录后开始编辑。</p>`;
    return;
  }

  const independentRows = state.recordDetail.values
    .filter((value) => value.kind === "independent")
    .map(buildValueRow)
    .join("");
  const dependentRows = state.recordDetail.values
    .filter((value) => value.kind === "dependent")
    .map(buildValueRow)
    .join("");

    editor.innerHTML = `
    <div class="header">
      <div class="record-title-block">
        <input id="record-name-input" value="${state.recordDetail.display_name}" />
        <p class="muted">低频操作：通常只在回看历史时修改记录名。</p>
      </div>
      <button id="rename-record-btn" type="button" class="ghost ${state.recordNameDirty ? "" : "hidden"}">保存记录名</button>
    </div>
    <div class="value-groups">
      <section class="value-section">
        <div class="value-section-title">
          <h4>自变量 X</h4>
          <p class="muted">输入你主动控制或观察到的条件。</p>
        </div>
        <div class="value-grid">${independentRows || '<p class="muted">还没有自变量。</p>'}</div>
      </section>
      <section class="value-section dependent-group">
        <div class="value-section-title">
          <h4>因变量 Y</h4>
          <p class="muted">输入结果项，洞察页会优先分析这些值。</p>
        </div>
        <div class="value-grid">${dependentRows || '<p class="muted">还没有因变量。</p>'}</div>
      </section>
    </div>
    ${renderPreviousRecordPreview()}
    <div class="editor-footer">
      <p class="muted">留空会保存为空值，FLOAT 支持算式，BOOL 统一按 0/1 存储。</p>
      <button id="save-record-btn" type="button">保存记录</button>
    </div>
  `;

  $("rename-record-btn").onclick = renameRecord;
  $("save-record-btn").onclick = saveRecordValues;
  $("record-name-input").addEventListener("input", onRecordNameInput);
  editor.querySelectorAll(".clear-btn").forEach((button) => {
    button.onclick = () => {
      const variableId = Number(button.dataset.variableId);
      const input = editor.querySelector(`[data-variable-id="${variableId}"]`);
      if (!input) return;
      if (input.classList.contains("bool-segmented")) setBoolSegmentValue(input, "null");
      else input.value = "";
    };
  });
  editor.querySelectorAll(".bool-segmented").forEach((group) => {
    group.querySelectorAll(".bool-chip").forEach((chip) => {
      chip.onclick = () => setBoolSegmentValue(group, chip.dataset.boolValue);
    });
  });
}

function onRecordNameInput(event) {
  if (!state.recordDetail) return;
  const displayName = event.target.value.trim();
  state.recordNameDirty = displayName !== "" && displayName !== state.recordDetail.display_name;
  $("rename-record-btn").classList.toggle("hidden", !state.recordNameDirty);
}

function setBoolSegmentValue(group, value) {
  group.dataset.value = value;
  group.querySelectorAll(".bool-chip").forEach((chip) => {
    chip.classList.toggle("active", chip.dataset.boolValue === value);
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
  state.projectItemTrash = await api(`/api/projects/${state.selectedProjectId}/trash`);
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
  state.projectTrash = await api("/api/trash/projects");
  renderProjects();
}

async function selectProject(projectId) {
  state.selectedProjectId = projectId;
  state.selectedRecordId = null;
  state.recordDetail = null;
  state.previewRecordDetail = null;
  state.recordSearch = "";
  state.editingProject = false;
  state.recordNameDirty = false;
  $("record-search").value = "";
  await refreshSelectedProject();
  renderProjects();
}

function backToProjects() {
  state.selectedProjectId = null;
  state.projectDetail = null;
  state.projectItemTrash = { variables: [], records: [] };
  state.selectedRecordId = null;
  state.recordDetail = null;
  state.previewRecordDetail = null;
  state.editingProject = false;
  state.recordNameDirty = false;
  setView();
  renderProjects();
}

async function deleteProject(projectId) {
  try {
    await api(`/api/projects/${projectId}`, { method: "DELETE" });
    if (state.selectedProjectId === projectId) backToProjects();
    await loadProjects();
    showToast("课题已移入垃圾箱");
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function restoreProject(projectId) {
  try {
    await api(`/api/trash/projects/${projectId}/restore`, { method: "POST" });
    await loadProjects();
    showToast("课题已还原");
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function deleteVariable(variableId) {
  try {
    await api(`/api/projects/${state.selectedProjectId}/variables/${variableId}`, { method: "DELETE" });
    await refreshSelectedProject();
    if (state.selectedRecordId) {
      state.recordDetail = await api(`/api/projects/${state.selectedProjectId}/records/${state.selectedRecordId}`);
    }
    renderProjectDetail();
    showToast("变量已移入垃圾箱");
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function restoreVariable(variableId) {
  try {
    await api(`/api/projects/${state.selectedProjectId}/trash/variables/${variableId}/restore`, { method: "POST" });
    await refreshSelectedProject();
    showToast("变量已还原");
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function deleteRecord(recordId) {
  try {
    await api(`/api/projects/${state.selectedProjectId}/records/${recordId}`, { method: "DELETE" });
    if (state.selectedRecordId === recordId) {
      state.selectedRecordId = null;
      state.recordDetail = null;
      state.previewRecordDetail = null;
    }
    await refreshSelectedProject();
    showToast("记录已移入垃圾箱");
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function restoreRecord(recordId) {
  try {
    await api(`/api/projects/${state.selectedProjectId}/trash/records/${recordId}/restore`, { method: "POST" });
    await refreshSelectedProject();
    showToast("记录已还原");
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function selectRecord(recordId) {
  state.selectedRecordId = recordId;
  state.recordNameDirty = false;
  state.recordDetail = await api(`/api/projects/${state.selectedProjectId}/records/${recordId}`);
  const currentIndex = state.projectDetail.records.findIndex((item) => item.id === recordId);
  const previous = currentIndex >= 0 ? state.projectDetail.records[currentIndex + 1] : null;
  state.previewRecordDetail = previous
    ? await api(`/api/projects/${state.selectedProjectId}/records/${previous.id}`)
    : null;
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
    const btn = $("rename-record-btn");
    const originalText = btn.textContent;
    btn.textContent = "保存中...";
    btn.disabled = true;
    
      state.recordDetail = await api(`/api/projects/${state.selectedProjectId}/records/${state.selectedRecordId}`, {
        method: "PUT",
        body: JSON.stringify({ display_name: displayName }),
      });
      state.recordNameDirty = false;
      
      btn.textContent = originalText;
      btn.disabled = false;
    
    await refreshSelectedProject();
    renderRecordEditor();
    showToast("记录名称已更新");
  } catch (error) {
    const btn = $("rename-record-btn");
    btn.textContent = "重试";
    btn.disabled = false;
    showToast(error.message, 'error');
  }
}

async function saveRecordValues() {
  const editor = $("record-editor");
  const payload = state.recordDetail.values.map((value) => {
    if (value.value_type === "bool") {
      const input = editor.querySelector(`.bool-segmented[data-variable-id="${value.variable_id}"]`);
      if (!input) return { variable_id: value.variable_id, value_text: null, is_null: true };
      const boolValue = input.dataset.value ?? "null";
      if (boolValue === "null") {
        return { variable_id: value.variable_id, value_text: null, is_null: true };
      }
      return { variable_id: value.variable_id, value_text: boolValue, is_null: false };
    }
    const input = editor.querySelector(`.numeric-input[data-variable-id="${value.variable_id}"]`);
    if (!input) return { variable_id: value.variable_id, value_text: null, is_null: true };
    const raw = typeof input.value === "string" ? input.value.trim() : "";
    return { variable_id: value.variable_id, value_text: raw, is_null: raw === "" };
  });
  try {
    const btn = $("save-record-btn");
    const originalText = btn.textContent;
    btn.textContent = "保存中...";
    btn.disabled = true;
    
    state.recordDetail = await api(`/api/projects/${state.selectedProjectId}/records/${state.selectedRecordId}/values`, {
      method: "PUT",
      body: JSON.stringify({ values: payload }),
    });
    
    await refreshSelectedProject();
    state.recordDetail = await api(`/api/projects/${state.selectedProjectId}/records/${state.selectedRecordId}`);
    renderRecordEditor();
    await loadCorrelation();
    
    btn.textContent = originalText;
    btn.disabled = false;
    
    $("save-feedback").textContent = "保存成功";
    $("save-feedback").classList.remove("hidden");
    $("save-hint").textContent = "已同步到本地数据文件";
    
    window.clearTimeout(state.saveFeedbackTimer);
    state.saveFeedbackTimer = window.setTimeout(() => {
      $("save-feedback").classList.add("hidden");
    }, 1600);
    
    showToast("记录数据已保存");
  } catch (error) {
    const btn = $("save-record-btn");
    btn.textContent = "重试";
    btn.disabled = false;
    showToast(error.message, 'error');
  }
}

async function createProject(event) {
  event.preventDefault();
  try {
    const btn = event.target.querySelector('button[type="submit"]');
    const originalText = btn.textContent;
    btn.textContent = "创建中...";
    btn.disabled = true;
    
    const project = await api("/api/projects", {
      method: "POST",
      body: JSON.stringify({
        name: $("project-name").value.trim(),
        description: $("project-description").value.trim(),
      }),
    });
    
    btn.textContent = originalText;
    btn.disabled = false;
    
    $("project-form").reset();
    await loadProjects();
    await selectProject(project.id);
    state.activeTab = "variables";
    document.querySelectorAll(".tab").forEach((tab) => {
      tab.classList.toggle("active", tab.dataset.tab === state.activeTab);
    });
    $("variables-tab").classList.remove("hidden");
    $("records-tab").classList.add("hidden");
    $("insights-tab").classList.add("hidden");
    showToast("课题创建成功");
  } catch (error) {
    const btn = event.target.querySelector('button[type="submit"]');
    btn.textContent = "重试";
    btn.disabled = false;
    showToast(error.message, 'error');
  }
}

async function createVariable(event) {
  event.preventDefault();
  try {
    const btn = event.target.querySelector('button[type="submit"]');
    const originalText = btn.textContent;
    btn.textContent = "添加中...";
    btn.disabled = true;
    
    await api(`/api/projects/${state.selectedProjectId}/variables`, {
      method: "POST",
      body: JSON.stringify({
        name: $("variable-name").value.trim(),
        kind: $("variable-kind").value,
        value_type: $("variable-type").value,
      }),
    });
    
    btn.textContent = originalText;
    btn.disabled = false;
    
    $("variable-form").reset();
    $("variable-kind").value = "independent";
    $("variable-type").value = "float";
    await refreshSelectedProject();
    if (state.selectedRecordId) {
      state.recordDetail = await api(`/api/projects/${state.selectedProjectId}/records/${state.selectedRecordId}`);
      renderRecordEditor();
    }
    showToast("变量添加成功");
  } catch (error) {
    const btn = event.target.querySelector('button[type="submit"]');
    btn.textContent = "重试";
    btn.disabled = false;
    showToast(error.message, 'error');
  }
}

async function createRecord() {
  try {
    const btn = $("new-record-btn");
    const originalText = btn.textContent;
    btn.textContent = "创建中...";
    btn.disabled = true;
    
    const record = await api(`/api/projects/${state.selectedProjectId}/records`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    
    btn.textContent = originalText;
    btn.disabled = false;
    
    await refreshSelectedProject();
    await selectRecord(record.id);
    showToast("记录创建成功");
  } catch (error) {
    const btn = $("new-record-btn");
    btn.textContent = "重试";
    btn.disabled = false;
    showToast(error.message, 'error');
  }
}

async function saveProjectDetail(event) {
  event.preventDefault();
  try {
    const btn = event.target.querySelector('button[type="submit"]');
    const originalText = btn.textContent;
    btn.textContent = "保存中...";
    btn.disabled = true;
    
    await api(`/api/projects/${state.selectedProjectId}`, {
      method: "PUT",
      body: JSON.stringify({
        name: $("edit-project-name").value.trim(),
        description: $("edit-project-description").value.trim(),
      }),
    });
    
    btn.textContent = originalText;
    btn.disabled = false;
    
    state.editingProject = false;
    await loadProjects();
    await refreshSelectedProject();
    renderProjects();
    showToast("课题信息已更新");
  } catch (error) {
    const btn = event.target.querySelector('button[type="submit"]');
    btn.textContent = "重试";
    btn.disabled = false;
    showToast(error.message, 'error');
  }
}

function startEditProject() {
  state.editingProject = true;
  renderProjectDetail();
}

function cancelEditProject() {
  state.editingProject = false;
  renderProjectDetail();
}

function onRecordSearch(event) {
  state.recordSearch = event.target.value;
  renderRecords();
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
    const btn = event.target.querySelector('button[type="submit"]');
    const originalText = btn.textContent;
    btn.textContent = "计算中...";
    btn.disabled = true;
    
    const result = await api(`/api/projects/${state.selectedProjectId}/insights/fit?${query.toString()}`);
    
    btn.textContent = originalText;
    btn.disabled = false;
    
    $("fit-result").innerHTML = `
      <p><strong>公式：</strong>${result.formula}</p>
      <p><strong>R²：</strong>${result.r2.toFixed(4)}</p>
      <p><strong>有效样本：</strong>${result.points_used}</p>
      <p><strong>预测值：</strong>${result.predicted_y === null ? "未提供 X" : formatValue(result.predicted_y)}</p>
    `;
    renderChart(result.scatter, result.curve);
    showToast("拟合计算完成");
  } catch (error) {
    const btn = event.target.querySelector('button[type="submit"]');
    btn.textContent = "重试";
    btn.disabled = false;
    $("fit-result").innerHTML = `<p class="error">${error.message}</p>`;
    $("fit-chart").innerHTML = "";
    showToast(error.message, 'error');
  }
}

async function login(event) {
  event.preventDefault();
  $("login-error").textContent = "";
  try {
    const btn = event.target.querySelector('button[type="submit"]');
    const originalText = btn.textContent;
    btn.textContent = "登录中...";
    btn.disabled = true;
    
    await loginWithPassword($("password-input").value, $("remember-password").checked);
    
    btn.textContent = originalText;
    btn.disabled = false;
    
    $("login-form").reset();
    $("remember-password").checked = true;
    await bootstrap();
  } catch (error) {
    const btn = event.target.querySelector('button[type="submit"]');
    btn.textContent = "登录";
    btn.disabled = false;
    $("login-error").textContent = error.message;
    showToast("登录失败", 'error');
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
      $("variables-tab").classList.toggle("hidden", state.activeTab !== "variables");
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
      renderProjects();
    }
  }
}

$("login-form").addEventListener("submit", login);
$("project-form").addEventListener("submit", createProject);
$("project-edit-form").addEventListener("submit", saveProjectDetail);
$("variable-form").addEventListener("submit", createVariable);
$("fit-form").addEventListener("submit", submitFit);
$("new-record-btn").addEventListener("click", createRecord);
$("edit-project-btn").addEventListener("click", startEditProject);
$("cancel-edit-project-btn").addEventListener("click", cancelEditProject);
$("back-to-projects-btn").addEventListener("click", backToProjects);
$("record-search").addEventListener("input", onRecordSearch);
$("logout-btn").addEventListener("click", logout);

bindTabs();
bootstrap();
