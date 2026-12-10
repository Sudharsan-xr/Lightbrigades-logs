(function () {
  "use strict";

  const STORAGE_KEY = "lightbrigades_logs_v1";
  const THEME_KEY = "lightbrigades_theme_v1";
  const COLORS = ["#6366f1", "#06b6d4", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6"];
  const TASK_STATUSES = ["To Do", "In Progress", "Review", "Blocked", "Done"];

  const ui = {
    view: "overview",
    taskMode: "table", // 'table' | 'board'
    search: "",
    projectId: "all",
    memberId: "all",
    taskStatus: "all",
    taskPriority: "all",
    taskOverdueOnly: false,
    taskSort: "dueDate",
    issueStatus: "all",
    issueSeverity: "all",
    checkinType: "all",
    drawerItem: null // { type: 'task'|'issue', id }
  };

  let state = loadState();
  initTheme();

  // ---- Utilities ----
  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function nowStamp() {
    const d = new Date();
    return `${d.toISOString().slice(0, 10)} ${d.toTimeString().slice(0, 5)}`;
  }

  function shiftDays(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  }

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function initials(name) {
    const parts = String(name || "?").trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function isOverdue(task) {
    return Boolean(task.dueDate && task.status !== "Done" && task.dueDate < todayIso());
  }

  function priorityRank(p) {
    return { Critical: 0, High: 1, Medium: 2, Low: 3 }[p] ?? 9;
  }

  function showToast(msg) {
    const container = document.getElementById("toast-container");
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  // ---- Theme ----
  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY) || "dark";
    applyTheme(saved);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_KEY, theme);
    const icon = document.getElementById("theme-toggle-icon");
    if (icon) icon.textContent = theme === "dark" ? "☀" : "☾";
  }

  // ---- State Persistence (Starts Clean & Empty) ----
  function createEmptyState() {
    return {
      meta: {
        nextTaskSeq: 1,
        nextIssueSeq: 1,
        nextLogSeq: 1,
        updatedAt: nowStamp()
      },
      members: [],
      projects: [],
      tasks: [],
      issues: [],
      checkins: []
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.tasks) && Array.isArray(parsed.projects)) {
          parsed.members = Array.isArray(parsed.members) ? parsed.members : [];
          parsed.issues = Array.isArray(parsed.issues) ? parsed.issues : [];
          parsed.checkins = Array.isArray(parsed.checkins) ? parsed.checkins : [];
          parsed.meta = parsed.meta || { nextTaskSeq: 1, nextIssueSeq: 1, nextLogSeq: 1 };
          if (!parsed.meta.nextLogSeq) parsed.meta.nextLogSeq = parsed.checkins.length + 1;
          return parsed;
        }
      }
    } catch (err) {
      console.warn("Could not load saved state:", err);
    }
    const clean = createEmptyState();
    saveStateRaw(clean);
    return clean;
  }

  function saveStateRaw(nextState) {
    nextState.meta.updatedAt = nowStamp();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
      const el = document.getElementById("save-status-text");
      if (el) el.textContent = `Saved ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    } catch (err) {
      console.error("Save failed:", err);
      showToast("Warning: could not write to browser storage.");
    }
  }

  function commit() {
    saveStateRaw(state);
    renderAll();
  }

  // ---- Filtering ----
  function getFilteredTasks() {
    const q = ui.search.trim().toLowerCase();
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const memberMap = new Map(state.members.map((m) => [m.id, m]));

    const filtered = state.tasks.filter((t) => {
      if (ui.projectId !== "all" && t.projectId !== ui.projectId) return false;
      if (ui.memberId !== "all" && t.assigneeId !== ui.memberId) return false;
      if (ui.taskStatus !== "all" && t.status !== ui.taskStatus) return false;
      if (ui.taskPriority !== "all" && t.priority !== ui.taskPriority) return false;
      if (ui.taskOverdueOnly && !isOverdue(t)) return false;
      if (q) {
        const projName = projectMap.get(t.projectId)?.name || "";
        const memName = memberMap.get(t.assigneeId)?.name || "";
        const logText = (t.logs || []).map((l) => l.text).join(" ");
        const haystack = `${t.code} ${t.title} ${t.notes || ""} ${projName} ${memName} ${logText}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (ui.taskSort === "progressDesc") return (b.progress || 0) - (a.progress || 0);
      if (ui.taskSort === "progressAsc") return (a.progress || 0) - (b.progress || 0);
      if (ui.taskSort === "priority") return priorityRank(a.priority) - priorityRank(b.priority);
      if (ui.taskSort === "updated") return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
      return (a.dueDate || "9999-12-31").localeCompare(b.dueDate || "9999-12-31");
    });

    return filtered;
  }

  function getFilteredIssues() {
    const q = ui.search.trim().toLowerCase();
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const memberMap = new Map(state.members.map((m) => [m.id, m]));
    const taskMap = new Map(state.tasks.map((t) => [t.id, t]));

    return state.issues.filter((iss) => {
      if (ui.projectId !== "all" && iss.projectId !== ui.projectId) return false;
      if (ui.memberId !== "all" && iss.ownerId !== ui.memberId) return false;
      if (ui.issueStatus !== "all" && iss.status !== ui.issueStatus) return false;
      if (ui.issueSeverity !== "all" && iss.severity !== ui.issueSeverity) return false;
      if (q) {
        const projName = projectMap.get(iss.projectId)?.name || "";
        const ownerName = memberMap.get(iss.ownerId)?.name || "";
        const taskTitle = iss.taskId ? (taskMap.get(iss.taskId)?.title || "") : "";
        const haystack = `${iss.code} ${iss.title} ${iss.description || ""} ${projName} ${ownerName} ${taskTitle}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }

  function getFilteredCheckins() {
    const q = ui.search.trim().toLowerCase();
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const memberMap = new Map(state.members.map((m) => [m.id, m]));

    return state.checkins.filter((c) => {
      if (ui.projectId !== "all" && c.projectId !== ui.projectId) return false;
      if (ui.memberId !== "all" && c.memberId !== ui.memberId) return false;
      if (ui.checkinType !== "all" && c.type !== ui.checkinType) return false;
      if (q) {
        const projName = projectMap.get(c.projectId)?.name || "";
        const memName = memberMap.get(c.memberId)?.name || "Whole Team";
        const haystack = `${c.code} ${c.type} ${c.summary || ""} ${c.nextAction || ""} ${projName} ${memName}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }

  function getScopedProjects() {
    return ui.projectId === "all" ? state.projects : state.projects.filter((p) => p.id === ui.projectId);
  }

  function getScopedMembers() {
    return ui.memberId === "all" ? state.members : state.members.filter((m) => m.id === ui.memberId);
  }

  // ---- Badge Helpers ----
  function statusBadgeClass(status) {
    switch (status) {
      case "Done":
      case "Resolved":
      case "Active":
      case "Available":
      case "Feedback":
        return "badge-success";
      case "In Progress":
      case "Investigating":
      case "Focused":
      case "1:1":
      case "Standup":
        return "badge-info";
      case "Review":
      case "At Risk":
      case "On Hold":
      case "Busy":
      case "Medium":
        return "badge-warning";
      case "Blocked":
      case "Open":
      case "Critical":
      case "Blocker":
      case "High":
        return "badge-danger";
      default:
        return "badge-neutral";
    }
  }

  function selectStatusClass(status) {
    return "status-" + String(status || "").toLowerCase().replace(/\s+/g, "-");
  }

  function progressBarClass(pct, status) {
    if (status === "Blocked") return "fill-danger";
    if (pct >= 100 || status === "Done") return "fill-success";
    if (pct < 35) return "fill-warning";
    return "";
  }

  // ---- Master Render ----
  function renderAll() {
    syncGlobalDropdowns();
    syncSidebarBadges();

    if (ui.view === "overview") renderOverview();
    if (ui.view === "tasks") renderTasks();
    if (ui.view === "issues") renderIssues();
    if (ui.view === "projects") renderProjects();
    if (ui.view === "team") renderTeam();
    if (ui.view === "workload") renderWorkload();
    if (ui.view === "checkins") renderCheckins();

    if (ui.drawerItem) renderDrawer();
  }

  function syncSidebarBadges() {
    document.getElementById("nav-tasks-count").textContent = state.tasks.length;
    document.getElementById("nav-issues-count").textContent = state.issues.filter((i) => i.status !== "Resolved").length;
    document.getElementById("nav-projects-count").textContent = state.projects.length;
    document.getElementById("nav-team-count").textContent = state.members.length;
    document.getElementById("nav-checkins-count").textContent = state.checkins.length;
  }

  function syncGlobalDropdowns() {
    const pSel = document.getElementById("global-project-filter");
    const mSel = document.getElementById("global-member-filter");

    pSel.innerHTML = `<option value="all">All Projects</option>` +
      state.projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
    pSel.value = state.projects.some((p) => p.id === ui.projectId) ? ui.projectId : "all";
    ui.projectId = pSel.value;

    mSel.innerHTML = `<option value="all">All Team Members</option>` +
      state.members.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("");
    mSel.value = state.members.some((m) => m.id === ui.memberId) ? ui.memberId : "all";
    ui.memberId = mSel.value;
  }

  // ---- Overview View ----
  function renderOverview() {
    const tasks = getFilteredTasks();
    const issues = getFilteredIssues();
    const projects = getScopedProjects();
    const members = getScopedMembers();

    const totalTasks = tasks.length;
    const doneTasks = tasks.filter((t) => t.status === "Done").length;
    const blockedTasks = tasks.filter((t) => t.status === "Blocked").length;
    const overdueTasks = tasks.filter(isOverdue).length;
    const avgProgress = totalTasks
      ? Math.round(tasks.reduce((s, t) => s + (Number(t.progress) || 0), 0) / totalTasks)
      : 0;
    const openIssues = issues.filter((i) => i.status !== "Resolved");

    // Hero Card with dynamic onboarding checklist & SVG completion ring
    const hasTeam = state.members.length > 0;
    const hasProjects = state.projects.length > 0;
    const hasTasks = state.tasks.length > 0;
    const radius = 26;
    const circ = 2 * Math.PI * radius;
    const dashOffset = circ - (avgProgress / 100) * circ;

    document.getElementById("overview-hero").innerHTML = `
      <div class="hero-left">
        <div class="hero-eyebrow">lightbrigade's logs · ${new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}</div>
        <h1 class="hero-title">${hasTeam || hasProjects ? "Team & Project Pulse" : "Welcome to lightbrigade's logs"}</h1>
        <p class="hero-desc">${
          hasTasks
            ? `Tracking ${totalTasks} assigned task${totalTasks === 1 ? "" : "s"} across ${projects.length} project${projects.length === 1 ? "" : "s"} and ${members.length} team member${members.length === 1 ? "" : "s"}.`
            : "Your workspace is clean and ready. Add your team members, create a project, and start assigning tasks."
        }</p>
        <div class="hero-steps">
          <button type="button" class="step-chip ${hasTeam ? "done" : ""}" id="hero-step-team">
            <span>${hasTeam ? "✓" : "1."}</span>
            <span>${hasTeam ? `${state.members.length} Team Member${state.members.length === 1 ? "" : "s"}` : "Add Your Team"}</span>
          </button>
          <button type="button" class="step-chip ${hasProjects ? "done" : ""}" id="hero-step-proj">
            <span>${hasProjects ? "✓" : "2."}</span>
            <span>${hasProjects ? `${state.projects.length} Project${state.projects.length === 1 ? "" : "s"}` : "Create a Project"}</span>
          </button>
          <button type="button" class="step-chip ${hasTasks ? "done" : ""}" id="hero-step-task">
            <span>${hasTasks ? "✓" : "3."}</span>
            <span>${hasTasks ? `${state.tasks.length} Task${state.tasks.length === 1 ? "" : "s"} Logged` : "Assign First Task"}</span>
          </button>
        </div>
      </div>
      <div class="hero-ring-wrap">
        <svg class="ring-svg" viewBox="0 0 66 66" aria-hidden="true">
          <defs>
            <linearGradient id="lbRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#6366f1"/>
              <stop offset="100%" stop-color="#06b6d4"/>
            </linearGradient>
          </defs>
          <circle class="ring-track" cx="33" cy="33" r="${radius}"/>
          <circle class="ring-fill" cx="33" cy="33" r="${radius}" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${dashOffset.toFixed(2)}"/>
        </svg>
        <div>
          <div style="font-size:22px;font-weight:800;letter-spacing:-0.02em">${avgProgress}%</div>
          <div style="font-size:12px;color:var(--text-muted)">Overall Progress</div>
          <button type="button" class="btn btn-primary btn-sm" id="hero-export-btn" style="margin-top:6px">⬇ Extract .xlsx</button>
        </div>
      </div>
    `;

    document.getElementById("hero-step-team").addEventListener("click", () => openMemberModal());
    document.getElementById("hero-step-proj").addEventListener("click", () => openProjectModal());
    document.getElementById("hero-step-task").addEventListener("click", () => openTaskModal());
    document.getElementById("hero-export-btn").addEventListener("click", exportFullWorkbook);

    // KPI Cards
    document.getElementById("overview-kpis").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Team Members</div>
        <div class="kpi-value">${members.length}</div>
        <div class="kpi-sub">Active roster</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Assigned Tasks</div>
        <div class="kpi-value">${totalTasks}</div>
        <div class="kpi-sub">${doneTasks} completed</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Blocked Tasks</div>
        <div class="kpi-value" style="color:${blockedTasks ? "var(--danger)" : "inherit"}">${blockedTasks}</div>
        <div class="kpi-sub">Need unblocking</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Overdue</div>
        <div class="kpi-value" style="color:${overdueTasks ? "var(--danger)" : "inherit"}">${overdueTasks}</div>
        <div class="kpi-sub">Past due date</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Open Issues</div>
        <div class="kpi-value" style="color:${openIssues.length ? "var(--warning)" : "inherit"}">${openIssues.length}</div>
        <div class="kpi-sub">${state.checkins.length} team logs recorded</div>
      </div>
    `;

    // Status Distribution Chart
    const chartColors = {
      "To Do": "#64748b",
      "In Progress": "#3b82f6",
      "Review": "#f59e0b",
      "Blocked": "#ef4444",
      "Done": "#22c55e"
    };
    const chartContainer = document.getElementById("overview-status-chart");
    if (!totalTasks) {
      chartContainer.innerHTML = `<div class="empty-state" style="padding:24px 10px"><p>Assign tasks to see live status distribution.</p></div>`;
    } else {
      chartContainer.innerHTML = `<div class="chart-bars">` +
        TASK_STATUSES.map((st) => {
          const count = tasks.filter((t) => t.status === st).length;
          const pct = Math.round((count / totalTasks) * 100);
          return `
            <div class="chart-bar-row">
              <span style="font-weight:600;color:var(--text-secondary)">${st}</span>
              <div class="chart-bar-track">
                <div class="chart-bar-fill" style="width:${pct}%;background:${chartColors[st]}"></div>
              </div>
              <span class="progress-pct">${count} (${pct}%)</span>
            </div>
          `;
        }).join("") + `</div>`;
    }

    // Team list
    const teamContainer = document.getElementById("overview-team-list");
    if (!members.length) {
      teamContainer.innerHTML = `
        <div class="empty-state" style="padding:22px 10px">
          <p>No team members added yet.</p>
          <button type="button" class="btn btn-primary btn-sm" id="ov-add-member">+ Add Team Member</button>
        </div>`;
      const btn = document.getElementById("ov-add-member");
      if (btn) btn.addEventListener("click", () => openMemberModal());
    } else {
      teamContainer.innerHTML = members.map((m) => {
        const mTasks = state.tasks.filter((t) => t.assigneeId === m.id);
        const mDone = mTasks.filter((t) => t.status === "Done").length;
        const mBlocked = mTasks.filter((t) => t.status === "Blocked").length;
        const mAvg = mTasks.length ? Math.round(mTasks.reduce((s, t) => s + (Number(t.progress) || 0), 0) / mTasks.length) : 0;
        return `
          <div class="stack-row" data-filter-member="${esc(m.id)}">
            <div class="stack-row-top">
              <div class="member-pill">
                <span class="avatar" style="background:${esc(m.color || "#6366f1")}">${esc(initials(m.name))}</span>
                <div>
                  <div class="stack-row-title">${esc(m.name)}</div>
                  <div style="font-size:11.5px;color:var(--text-muted)">${esc(m.role || "Team Member")}</div>
                </div>
              </div>
              <span class="progress-pct">${mAvg}%</span>
            </div>
            <div class="progress-bar-track">
              <div class="progress-bar-fill ${progressBarClass(mAvg)}" style="width:${mAvg}%"></div>
            </div>
            <div class="stack-row-meta">
              <span>${mTasks.length} assigned</span>
              <span>·</span>
              <span>${mDone} done</span>
              ${mBlocked ? `<span>· <strong style="color:var(--danger)">${mBlocked} blocked</strong></span>` : ""}
            </div>
          </div>
        `;
      }).join("");
    }

    // Projects list
    const projContainer = document.getElementById("overview-projects-list");
    if (!projects.length) {
      projContainer.innerHTML = `
        <div class="empty-state" style="padding:22px 10px">
          <p>No projects created yet.</p>
          <button type="button" class="btn btn-secondary btn-sm" id="ov-add-proj">+ Create Project</button>
        </div>`;
      const btn = document.getElementById("ov-add-proj");
      if (btn) btn.addEventListener("click", () => openProjectModal());
    } else {
      projContainer.innerHTML = projects.map((p) => {
        const pTasks = state.tasks.filter((t) => t.projectId === p.id);
        const pAvg = pTasks.length ? Math.round(pTasks.reduce((s, t) => s + (Number(t.progress) || 0), 0) / pTasks.length) : 0;
        const pOpenIssues = state.issues.filter((i) => i.projectId === p.id && i.status !== "Resolved").length;
        return `
          <div class="stack-row" data-filter-project="${esc(p.id)}">
            <div class="stack-row-top">
              <div class="project-chip">
                <span class="color-dot" style="background:${esc(p.color || "#6366f1")}"></span>
                <span class="stack-row-title">${esc(p.name)}</span>
              </div>
              <span class="badge ${statusBadgeClass(p.status)}">${esc(p.status)}</span>
            </div>
            <div class="progress-bar-track">
              <div class="progress-bar-fill ${progressBarClass(pAvg, p.status === "At Risk" ? "Blocked" : "")}" style="width:${pAvg}%"></div>
            </div>
            <div class="stack-row-meta">
              <span><strong>${pAvg}%</strong> avg progress</span>
              <span>·</span>
              <span>${pTasks.length} tasks</span>
              <span>·</span>
              <span>${pOpenIssues} open issues</span>
            </div>
          </div>
        `;
      }).join("");
    }

    // Alerts list (Open Issues + Urgent Tasks)
    const alertsContainer = document.getElementById("overview-alerts-list");
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const items = [
      ...openIssues.slice(0, 3).map((iss) => ({ kind: "issue", item: iss })),
      ...tasks.filter((t) => t.status !== "Done").sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority)).slice(0, 3).map((t) => ({ kind: "task", item: t }))
    ];
    if (!items.length) {
      alertsContainer.innerHTML = `<div class="empty-state" style="padding:22px 10px"><p>No open issues or pending tasks.</p></div>`;
    } else {
      alertsContainer.innerHTML = items.map(({ kind, item }) => {
        const proj = projectMap.get(item.projectId);
        if (kind === "issue") {
          return `
            <div class="stack-row" data-open-drawer="issue" data-id="${esc(item.id)}">
              <div class="stack-row-top">
                <span class="stack-row-title"><span class="mono-id">${esc(item.code)}</span> ${esc(item.title)}</span>
                <span class="badge ${statusBadgeClass(item.severity)}">${esc(item.severity)}</span>
              </div>
              <div class="stack-row-meta">
                <span class="badge ${statusBadgeClass(item.status)}">${esc(item.status)}</span>
                <span>${esc(proj ? proj.name : "General")}</span>
              </div>
            </div>
          `;
        }
        return `
          <div class="stack-row" data-open-drawer="task" data-id="${esc(item.id)}">
            <div class="stack-row-top">
              <span class="stack-row-title"><span class="mono-id">${esc(item.code)}</span> ${esc(item.title)}</span>
              <span class="badge ${statusBadgeClass(item.status)}">${esc(item.status)} · ${Number(item.progress) || 0}%</span>
            </div>
            <div class="stack-row-meta">
              <span class="badge ${statusBadgeClass(item.priority)}">${esc(item.priority)}</span>
              <span>${esc(proj ? proj.name : "Unassigned")}</span>
              ${item.dueDate ? `<span class="${isOverdue(item) ? "overdue-text" : ""}">· Due ${esc(item.dueDate)}</span>` : ""}
            </div>
          </div>
        `;
      }).join("");
    }
  }

  // ---- Tasks View (Table + Dynamic Drag & Drop Board) ----
  function renderTasks() {
    const tasks = getFilteredTasks();
    const tablePanel = document.getElementById("tasks-table-panel");
    const boardEl = document.getElementById("tasks-board");
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const memberMap = new Map(state.members.map((m) => [m.id, m]));

    document.querySelectorAll("[data-task-mode]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.taskMode === ui.taskMode);
    });

    if (ui.taskMode === "board") {
      tablePanel.hidden = true;
      boardEl.hidden = false;
      renderTasksBoard(tasks, projectMap, memberMap);
      return;
    }

    tablePanel.hidden = false;
    boardEl.hidden = true;

    const tbody = document.getElementById("tasks-tbody");
    const emptyEl = document.getElementById("tasks-empty");

    if (!tasks.length) {
      tbody.innerHTML = "";
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    tbody.innerHTML = tasks.map((t) => {
      const proj = projectMap.get(t.projectId);
      const mem = memberMap.get(t.assigneeId);
      const openIssues = state.issues.filter((i) => i.taskId === t.id && i.status !== "Resolved").length;
      const overdue = isOverdue(t);
      const latestNote = (t.logs && t.logs.length > 0) ? `[${t.logs[0].date}] ${t.logs[0].text}` : (t.notes || "");

      return `
        <tr data-task-id="${esc(t.id)}">
          <td><span class="mono-id">${esc(t.code)}</span></td>
          <td class="task-title-cell" data-open-drawer="task" data-id="${esc(t.id)}">
            <div class="task-title-main">${esc(t.title)}</div>
            ${latestNote ? `<div class="task-note-preview">${esc(latestNote)}</div>` : ""}
          </td>
          <td>
            ${proj
              ? `<span class="project-chip"><span class="color-dot" style="background:${esc(proj.color || "#6366f1")}"></span>${esc(proj.name)}</span>`
              : `<span style="color:var(--text-muted)">Unassigned</span>`}
          </td>
          <td>
            ${mem
              ? `<span class="member-pill"><span class="avatar" style="background:${esc(mem.color || "#6366f1")}">${esc(initials(mem.name))}</span>${esc(mem.name)}</span>`
              : `<span style="color:var(--text-muted)">Unassigned</span>`}
          </td>
          <td><span class="badge ${statusBadgeClass(t.priority)}">${esc(t.priority)}</span></td>
          <td>
            <select class="inline-select ${selectStatusClass(t.status)}" data-inline-task-status="${esc(t.id)}" aria-label="Task status">
              ${TASK_STATUSES.map((s) => `<option value="${s}" ${t.status === s ? "selected" : ""}>${s}</option>`).join("")}
            </select>
          </td>
          <td>
            <div class="progress-inline">
              <div class="progress-inline-top">
                <input type="range" min="0" max="100" step="5" value="${Number(t.progress) || 0}" class="progress-range" data-inline-task-progress="${esc(t.id)}" aria-label="Progress percentage" />
                <span class="progress-pct">${Number(t.progress) || 0}%</span>
              </div>
              <div class="progress-quick-btns">
                ${[0, 25, 50, 75, 100].map((v) =>
                  `<button type="button" class="quick-pct-btn" data-quick-pct="${v}" data-task-id="${esc(t.id)}">${v}%</button>`
                ).join("")}
              </div>
            </div>
          </td>
          <td>
            ${t.dueDate
              ? `<span class="${overdue ? "overdue-text" : ""}">${esc(t.dueDate)}</span>${overdue ? `<div style="font-size:10.5px" class="overdue-text">Overdue</div>` : ""}`
              : `<span style="color:var(--text-muted)">—</span>`}
          </td>
          <td>
            ${openIssues
              ? `<button type="button" class="badge badge-danger" style="border:0;cursor:pointer" data-open-drawer="task" data-id="${esc(t.id)}">${openIssues} open</button>`
              : `<span style="color:var(--text-muted)">0</span>`}
          </td>
          <td style="text-align:right;white-space:nowrap;">
            <button type="button" class="btn btn-ghost btn-sm" data-open-drawer="task" data-id="${esc(t.id)}">Notes</button>
            <button type="button" class="btn btn-ghost btn-sm" data-edit-task="${esc(t.id)}">Edit</button>
          </td>
        </tr>
      `;
    }).join("");
  }

  function renderTasksBoard(tasks, projectMap, memberMap) {
    const boardEl = document.getElementById("tasks-board");
    boardEl.innerHTML = TASK_STATUSES.map((st) => {
      const colTasks = tasks.filter((t) => t.status === st);
      return `
        <div class="kanban-col" data-drop-status="${st}">
          <div class="kanban-col-head">
            <span>${st}</span>
            <span class="badge ${statusBadgeClass(st)}">${colTasks.length}</span>
          </div>
          ${colTasks.map((t) => {
            const proj = projectMap.get(t.projectId);
            const mem = memberMap.get(t.assigneeId);
            const pct = Number(t.progress) || 0;
            return `
              <div class="kanban-card" draggable="true" data-drag-task="${esc(t.id)}" data-open-drawer="task" data-id="${esc(t.id)}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                  <span class="mono-id">${esc(t.code)}</span>
                  <span class="badge ${statusBadgeClass(t.priority)}">${esc(t.priority)}</span>
                </div>
                <div style="font-weight:600;font-size:13.5px">${esc(t.title)}</div>
                <div class="progress-bar-track">
                  <div class="progress-bar-fill ${progressBarClass(pct, t.status)}" style="width:${pct}%"></div>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:var(--text-muted)">
                  <span>${esc(mem ? mem.name : "Unassigned")}</span>
                  <strong>${pct}%</strong>
                </div>
                ${proj ? `<div class="project-chip" style="font-size:11px;color:var(--text-muted)"><span class="color-dot" style="background:${esc(proj.color || "#6366f1")}"></span>${esc(proj.name)}</div>` : ""}
              </div>
            `;
          }).join("")}
        </div>
      `;
    }).join("");

    // Drag & Drop handlers
    boardEl.querySelectorAll("[data-drag-task]").forEach((card) => {
      card.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("text/plain", card.dataset.dragTask);
      });
    });
    boardEl.querySelectorAll("[data-drop-status]").forEach((col) => {
      col.addEventListener("dragover", (e) => {
        e.preventDefault();
        col.classList.add("drag-over");
      });
      col.addEventListener("dragleave", () => col.classList.remove("drag-over"));
      col.addEventListener("drop", (e) => {
        e.preventDefault();
        col.classList.remove("drag-over");
        const taskId = e.dataTransfer.getData("text/plain");
        const task = state.tasks.find((t) => t.id === taskId);
        if (!task) return;
        task.status = col.dataset.dropStatus;
        if (task.status === "Done") task.progress = 100;
        task.updatedAt = nowStamp();
        commit();
        showToast(`Moved ${task.code} to ${task.status}`);
      });
    });
  }

  // ---- Issues View ----
  function renderIssues() {
    const issues = getFilteredIssues();
    const tbody = document.getElementById("issues-tbody");
    const emptyEl = document.getElementById("issues-empty");
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const memberMap = new Map(state.members.map((m) => [m.id, m]));
    const taskMap = new Map(state.tasks.map((t) => [t.id, t]));

    if (!issues.length) {
      tbody.innerHTML = "";
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    tbody.innerHTML = issues.map((iss) => {
      const proj = projectMap.get(iss.projectId);
      const owner = memberMap.get(iss.ownerId);
      const task = iss.taskId ? taskMap.get(iss.taskId) : null;
      return `
        <tr>
          <td><span class="mono-id">${esc(iss.code)}</span></td>
          <td class="task-title-cell" data-open-drawer="issue" data-id="${esc(iss.id)}">
            <div class="task-title-main">${esc(iss.title)}</div>
            ${iss.description ? `<div class="task-note-preview">${esc(iss.description)}</div>` : ""}
          </td>
          <td>
            ${proj
              ? `<span class="project-chip"><span class="color-dot" style="background:${esc(proj.color || "#6366f1")}"></span>${esc(proj.name)}</span>`
              : `<span style="color:var(--text-muted)">General</span>`}
          </td>
          <td>
            ${task
              ? `<button type="button" class="btn btn-ghost btn-sm" style="padding:2px 6px" data-open-drawer="task" data-id="${esc(task.id)}"><span class="mono-id">${esc(task.code)}</span> ${esc(task.title.slice(0, 22))}${task.title.length > 22 ? "…" : ""}</button>`
              : `<span style="color:var(--text-muted)">—</span>`}
          </td>
          <td><span class="badge ${statusBadgeClass(iss.severity)}">${esc(iss.severity)}</span></td>
          <td>
            <select class="inline-select ${selectStatusClass(iss.status)}" data-inline-issue-status="${esc(iss.id)}" aria-label="Issue status">
              ${["Open", "Investigating", "Resolved"].map((s) => `<option value="${s}" ${iss.status === s ? "selected" : ""}>${s}</option>`).join("")}
            </select>
          </td>
          <td>
            ${owner
              ? `<span class="member-pill"><span class="avatar" style="background:${esc(owner.color || "#6366f1")}">${esc(initials(owner.name))}</span>${esc(owner.name)}</span>`
              : `<span style="color:var(--text-muted)">Unassigned</span>`}
          </td>
          <td>${esc(iss.reportedDate || "—")}</td>
          <td style="text-align:right;white-space:nowrap;">
            <button type="button" class="btn btn-ghost btn-sm" data-open-drawer="issue" data-id="${esc(iss.id)}">Notes</button>
            <button type="button" class="btn btn-ghost btn-sm" data-edit-issue="${esc(iss.id)}">Edit</button>
          </td>
        </tr>
      `;
    }).join("");
  }

  // ---- Projects View ----
  function renderProjects() {
    const grid = document.getElementById("projects-grid");
    const memberMap = new Map(state.members.map((m) => [m.id, m]));

    if (!state.projects.length) {
      grid.innerHTML = `
        <div class="panel empty-state" style="grid-column:1/-1">
          <p>No projects created yet. Add your first project to organize tasks and issues.</p>
          <button type="button" class="btn btn-primary btn-sm" id="projects-empty-add">+ New Project</button>
        </div>
      `;
      document.getElementById("projects-empty-add")?.addEventListener("click", () => openProjectModal());
      return;
    }

    grid.innerHTML = state.projects.map((p) => {
      const pTasks = state.tasks.filter((t) => t.projectId === p.id);
      const pDone = pTasks.filter((t) => t.status === "Done").length;
      const pAvg = pTasks.length ? Math.round(pTasks.reduce((s, t) => s + (Number(t.progress) || 0), 0) / pTasks.length) : 0;
      const pIssues = state.issues.filter((i) => i.projectId === p.id && i.status !== "Resolved").length;
      const lead = memberMap.get(p.leadId);

      return `
        <article class="entity-card">
          <div class="entity-card-header">
            <div class="project-chip">
              <span class="color-dot" style="width:11px;height:11px;background:${esc(p.color || "#6366f1")}"></span>
              <h3 class="entity-card-title">${esc(p.name)}</h3>
            </div>
            <span class="badge ${statusBadgeClass(p.status)}">${esc(p.status)}</span>
          </div>
          <p class="entity-card-desc">${esc(p.description || "No description provided.")}</p>
          <div>
            <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">
              <span style="color:var(--text-secondary)">Overall Progress</span>
              <strong>${pAvg}%</strong>
            </div>
            <div class="progress-bar-track">
              <div class="progress-bar-fill ${progressBarClass(pAvg)}" style="width:${pAvg}%"></div>
            </div>
          </div>
          <div class="entity-stats">
            <div>
              <div class="entity-stat-label">Tasks</div>
              <div class="entity-stat-val">${pDone}/${pTasks.length}</div>
            </div>
            <div>
              <div class="entity-stat-label">Open Issues</div>
              <div class="entity-stat-val" style="color:${pIssues ? "var(--danger)" : "inherit"}">${pIssues}</div>
            </div>
            <div>
              <div class="entity-stat-label">Target</div>
              <div class="entity-stat-val" style="font-size:12.5px">${esc(p.targetDate || "—")}</div>
            </div>
          </div>
          <div class="entity-card-footer">
            <span style="font-size:12px;color:var(--text-muted)">Lead: ${esc(lead ? lead.name : "Unassigned")}</span>
            <div style="display:flex;gap:6px">
              <button type="button" class="btn btn-secondary btn-sm" data-filter-project="${esc(p.id)}">View Tasks</button>
              <button type="button" class="btn btn-ghost btn-sm" data-edit-project="${esc(p.id)}">Edit</button>
            </div>
          </div>
        </article>
      `;
    }).join("");
  }

  // ---- Team Roster View ----
  function renderTeam() {
    const grid = document.getElementById("team-grid");
    if (!state.members.length) {
      grid.innerHTML = `
        <div class="panel empty-state" style="grid-column:1/-1">
          <p>Your team roster is empty. Add your team members so you can assign tasks, balance workload, and log check-ins.</p>
          <button type="button" class="btn btn-primary btn-sm" id="team-empty-add">+ Add First Team Member</button>
        </div>
      `;
      document.getElementById("team-empty-add")?.addEventListener("click", () => openMemberModal());
      return;
    }

    grid.innerHTML = state.members.map((m) => {
      const mTasks = state.tasks.filter((t) => t.assigneeId === m.id);
      const mDone = mTasks.filter((t) => t.status === "Done").length;
      const mBlocked = mTasks.filter((t) => t.status === "Blocked").length;
      const mAvg = mTasks.length ? Math.round(mTasks.reduce((s, t) => s + (Number(t.progress) || 0), 0) / mTasks.length) : 0;
      const skills = String(m.skills || "").split(",").map((s) => s.trim()).filter(Boolean);

      return `
        <article class="entity-card">
          <div class="entity-card-header">
            <div class="member-pill">
              <span class="avatar avatar-lg" style="background:${esc(m.color || "#6366f1")}">${esc(initials(m.name))}</span>
              <div>
                <h3 class="entity-card-title">${esc(m.name)}</h3>
                <div style="font-size:12.5px;color:var(--text-muted)">${esc(m.role || "Team Member")}</div>
              </div>
            </div>
            <span class="badge ${statusBadgeClass(m.availability || "Available")}">${esc(m.availability || "Available")}</span>
          </div>
          ${skills.length ? `<div style="display:flex;gap:5px;flex-wrap:wrap">${skills.map((sk) => `<span class="tag-chip">${esc(sk)}</span>`).join("")}</div>` : ""}
          ${m.notes ? `<p class="entity-card-desc">${esc(m.notes)}</p>` : ""}
          <div>
            <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">
              <span style="color:var(--text-secondary)">Avg Completion</span>
              <strong>${mAvg}%</strong>
            </div>
            <div class="progress-bar-track">
              <div class="progress-bar-fill ${progressBarClass(mAvg)}" style="width:${mAvg}%"></div>
            </div>
          </div>
          <div class="entity-stats">
            <div>
              <div class="entity-stat-label">Assigned</div>
              <div class="entity-stat-val">${mTasks.length}</div>
            </div>
            <div>
              <div class="entity-stat-label">Completed</div>
              <div class="entity-stat-val">${mDone}</div>
            </div>
            <div>
              <div class="entity-stat-label">Blocked</div>
              <div class="entity-stat-val" style="color:${mBlocked ? "var(--danger)" : "inherit"}">${mBlocked}</div>
            </div>
          </div>
          <div class="entity-card-footer">
            <span style="font-size:12px;color:var(--text-muted)">${esc(m.contact || `Cap: ${Number(m.capacity) || 5} tasks`)}</span>
            <div style="display:flex;gap:6px">
              <button type="button" class="btn btn-secondary btn-sm" data-assign-to-member="${esc(m.id)}">+ Task</button>
              <button type="button" class="btn btn-ghost btn-sm" data-filter-member="${esc(m.id)}">Tasks</button>
              <button type="button" class="btn btn-ghost btn-sm" data-edit-member="${esc(m.id)}">Edit</button>
            </div>
          </div>
        </article>
      `;
    }).join("");
  }

  // ---- Workload & Capacity View ----
  function renderWorkload() {
    const strip = document.getElementById("workload-summary-strip");
    const list = document.getElementById("workload-list");
    const unassigned = state.tasks.filter((t) => !t.assigneeId && t.status !== "Done");

    const overCap = state.members.filter((m) => {
      const activeCount = state.tasks.filter((t) => t.assigneeId === m.id && t.status !== "Done").length;
      return activeCount > (Number(m.capacity) || 5);
    }).length;

    const avgLoad = state.members.length
      ? Math.round(state.members.reduce((sum, m) => {
          const active = state.tasks.filter((t) => t.assigneeId === m.id && t.status !== "Done").length;
          const cap = Number(m.capacity) || 5;
          return sum + Math.min(150, (active / cap) * 100);
        }, 0) / state.members.length)
      : 0;

    strip.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Team Size</div>
        <div class="kpi-value">${state.members.length}</div>
        <div class="kpi-sub">Members on roster</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Avg Utilization</div>
        <div class="kpi-value">${avgLoad}%</div>
        <div class="kpi-sub">Active tasks vs capacity</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Over Capacity</div>
        <div class="kpi-value" style="color:${overCap ? "var(--danger)" : "inherit"}">${overCap}</div>
        <div class="kpi-sub">Members above target</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Unassigned Tasks</div>
        <div class="kpi-value" style="color:${unassigned.length ? "var(--warning)" : "inherit"}">${unassigned.length}</div>
        <div class="kpi-sub">Waiting for owner</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Active Tasks</div>
        <div class="kpi-value">${state.tasks.filter((t) => t.status !== "Done").length}</div>
        <div class="kpi-sub">In progress / pending</div>
      </div>
    `;

    if (!state.members.length && !unassigned.length) {
      list.innerHTML = `
        <div class="panel empty-state">
          <p>Add team members first to track capacity and balance task assignments.</p>
          <button type="button" class="btn btn-primary btn-sm" id="wl-add-member">+ Add Team Member</button>
        </div>`;
      document.getElementById("wl-add-member")?.addEventListener("click", () => openMemberModal());
      return;
    }

    const parts = [];
    if (unassigned.length) {
      parts.push(`
        <div class="workload-card" style="border-color:rgba(245,158,11,0.4)">
          <div class="panel-header">
            <h2 style="color:var(--warning)">Unassigned Tasks (${unassigned.length})</h2>
            <span class="panel-tag">Assign below</span>
          </div>
          ${unassigned.map((t) => renderWorkloadTaskRow(t)).join("")}
        </div>
      `);
    }

    state.members.forEach((m) => {
      const activeTasks = state.tasks.filter((t) => t.assigneeId === m.id && t.status !== "Done");
      const cap = Number(m.capacity) || 5;
      const utilPct = Math.round((activeTasks.length / cap) * 100);
      const barPct = Math.min(100, utilPct);
      const barClass = utilPct > 100 ? "fill-danger" : utilPct >= 80 ? "fill-warning" : "fill-success";

      parts.push(`
        <div class="workload-card">
          <div class="stack-row-top">
            <div class="member-pill">
              <span class="avatar avatar-lg" style="background:${esc(m.color || "#6366f1")}">${esc(initials(m.name))}</span>
              <div>
                <div style="font-weight:700;font-size:15px">${esc(m.name)}</div>
                <div style="font-size:12px;color:var(--text-muted)">${esc(m.role || "Team Member")} · ${esc(m.availability || "Available")}</div>
              </div>
            </div>
            <div style="text-align:right">
              <div style="font-weight:700;font-size:14px">${activeTasks.length} / ${cap} active tasks (${utilPct}%)</div>
              <div style="font-size:11.5px;color:${utilPct > 100 ? "var(--danger)" : "var(--text-muted)"}">${utilPct > 100 ? "Over capacity — consider reassigning" : "Healthy capacity"}</div>
            </div>
          </div>
          <div class="progress-bar-track">
            <div class="progress-bar-fill ${barClass}" style="width:${barPct}%"></div>
          </div>
          ${activeTasks.length
            ? `<div class="stack-list">${activeTasks.map((t) => renderWorkloadTaskRow(t)).join("")}</div>`
            : `<div style="font-size:12.5px;color:var(--text-muted)">No active tasks assigned. <button type="button" class="btn btn-ghost btn-sm" data-assign-to-member="${esc(m.id)}">+ Assign Task</button></div>`}
        </div>
      `);
    });

    list.innerHTML = parts.join("");
  }

  function renderWorkloadTaskRow(t) {
    return `
      <div class="workload-task-row">
        <div style="display:flex;align-items:center;gap:8px;min-width:200px;flex:1;cursor:pointer" data-open-drawer="task" data-id="${esc(t.id)}">
          <span class="mono-id">${esc(t.code)}</span>
          <span style="font-weight:600">${esc(t.title)}</span>
          <span class="badge ${statusBadgeClass(t.status)}">${esc(t.status)} · ${Number(t.progress) || 0}%</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <span style="font-size:12px;color:var(--text-muted)">Owner:</span>
          <select class="select-compact" data-reassign-task="${esc(t.id)}" aria-label="Reassign task">
            <option value="">Unassigned</option>
            ${state.members.map((m) => `<option value="${esc(m.id)}" ${t.assigneeId === m.id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}
          </select>
        </div>
      </div>
    `;
  }

  // ---- 1:1 & Team Check-Ins View ----
  function renderCheckins() {
    const list = document.getElementById("checkins-list");
    const logs = getFilteredCheckins();
    const memberMap = new Map(state.members.map((m) => [m.id, m]));
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));

    if (!logs.length) {
      list.innerHTML = `
        <div class="panel empty-state">
          <p>No team logs recorded yet. Log 1:1 notes, standup summaries, wins, or blockers here.</p>
          <button type="button" class="btn btn-primary btn-sm" id="ci-empty-add">+ New Team Log</button>
        </div>`;
      document.getElementById("ci-empty-add")?.addEventListener("click", () => openCheckinModal());
      return;
    }

    list.innerHTML = logs.map((c) => {
      const mem = c.memberId ? memberMap.get(c.memberId) : null;
      const proj = c.projectId ? projectMap.get(c.projectId) : null;
      return `
        <article class="entity-card">
          <div class="stack-row-top">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <span class="mono-id">${esc(c.code)}</span>
              <span class="badge ${statusBadgeClass(c.type)}">${esc(c.type)}</span>
              ${mem
                ? `<span class="member-pill"><span class="avatar" style="background:${esc(mem.color || "#6366f1")}">${esc(initials(mem.name))}</span><strong>${esc(mem.name)}</strong></span>`
                : `<span class="badge badge-neutral">Whole Team</span>`}
              ${proj ? `<span class="project-chip"><span class="color-dot" style="background:${esc(proj.color || "#6366f1")}"></span>${esc(proj.name)}</span>` : ""}
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              <span style="font-size:12px;color:var(--text-muted)">${esc(c.date)}</span>
              <button type="button" class="btn btn-ghost btn-sm" data-edit-checkin="${esc(c.id)}">Edit</button>
              <button type="button" class="btn btn-ghost btn-sm" data-delete-checkin="${esc(c.id)}">Delete</button>
            </div>
          </div>
          <div style="white-space:pre-wrap;font-size:13.5px;color:var(--text-primary)">${esc(c.summary)}</div>
          ${c.nextAction ? `<div style="font-size:12.5px;color:var(--accent-2)"><strong>Next Action:</strong> ${esc(c.nextAction)}</div>` : ""}
        </article>
      `;
    }).join("");
  }

  // ---- Detail Drawer ----
  function openDrawer(type, id) {
    ui.drawerItem = { type, id };
    document.getElementById("drawer-backdrop").hidden = false;
    const drawer = document.getElementById("detail-drawer");
    drawer.classList.add("open");
    drawer.setAttribute("aria-hidden", "false");
    renderDrawer();
  }

  function closeDrawer() {
    ui.drawerItem = null;
    document.getElementById("drawer-backdrop").hidden = true;
    const drawer = document.getElementById("detail-drawer");
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
  }

  function renderDrawer() {
    if (!ui.drawerItem) return;
    const { type, id } = ui.drawerItem;
    const body = document.getElementById("drawer-body");
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const memberMap = new Map(state.members.map((m) => [m.id, m]));

    if (type === "task") {
      const task = state.tasks.find((t) => t.id === id);
      if (!task) { closeDrawer(); return; }
      const proj = projectMap.get(task.projectId);
      const mem = memberMap.get(task.assigneeId);
      const linkedIssues = state.issues.filter((i) => i.taskId === task.id);

      document.getElementById("drawer-item-id").textContent = task.code;
      document.getElementById("drawer-title").textContent = task.title;

      body.innerHTML = `
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <span class="badge ${statusBadgeClass(task.status)}">${esc(task.status)}</span>
          <span class="badge ${statusBadgeClass(task.priority)}">${esc(task.priority)} Priority</span>
          <span class="badge badge-neutral">${Number(task.progress) || 0}% Complete</span>
        </div>

        <div class="entity-stats">
          <div>
            <div class="entity-stat-label">Project</div>
            <div class="entity-stat-val" style="font-size:13px">${esc(proj ? proj.name : "Unassigned")}</div>
          </div>
          <div>
            <div class="entity-stat-label">Assigned To</div>
            <div class="entity-stat-val" style="font-size:13px">${esc(mem ? mem.name : "Unassigned")}</div>
          </div>
          <div>
            <div class="entity-stat-label">Due Date</div>
            <div class="entity-stat-val ${isOverdue(task) ? "overdue-text" : ""}" style="font-size:13px">${esc(task.dueDate || "—")}</div>
          </div>
        </div>

        <div class="form-field">
          <label>Quick Progress Update</label>
          <div style="display:flex;align-items:center;gap:10px">
            <input type="range" min="0" max="100" step="5" value="${Number(task.progress) || 0}" id="drawer-progress-range" style="flex:1;accent-color:var(--accent)" />
            <strong id="drawer-progress-val" class="progress-pct">${Number(task.progress) || 0}%</strong>
          </div>
        </div>

        <div class="form-field">
          <label>Summary / Current Notes</label>
          <textarea id="drawer-notes-input" rows="3">${esc(task.notes || "")}</textarea>
          <div style="display:flex;justify-content:flex-end;margin-top:4px">
            <button type="button" class="btn btn-secondary btn-sm" id="drawer-save-notes">Save Summary</button>
          </div>
        </div>

        <form id="drawer-log-form" class="form-field">
          <label>Add Manager Check-In Note (Timestamped)</label>
          <textarea id="drawer-new-log" rows="2" placeholder="Record progress update, blocker, or check-in note..."></textarea>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px">
            <button type="button" class="btn btn-ghost btn-sm" id="drawer-log-issue-btn">+ Log Issue for Task</button>
            <button type="submit" class="btn btn-primary btn-sm">Add Check-in</button>
          </div>
        </form>

        <div>
          <div style="font-size:12px;font-weight:700;color:var(--text-secondary);margin-bottom:6px">Check-in History (${(task.logs || []).length})</div>
          <div class="log-list">
            ${(task.logs || []).length
              ? task.logs.map((l) => `<div class="log-entry"><div class="log-entry-date">${esc(l.date)}</div><div class="log-entry-text">${esc(l.text)}</div></div>`).join("")
              : `<div style="font-size:12.5px;color:var(--text-muted)">No check-in notes logged yet.</div>`}
          </div>
        </div>

        <div>
          <div style="font-size:12px;font-weight:700;color:var(--text-secondary);margin-bottom:6px">Linked Issues (${linkedIssues.length})</div>
          <div class="log-list">
            ${linkedIssues.length
              ? linkedIssues.map((iss) => `
                <div class="stack-row" data-open-drawer="issue" data-id="${esc(iss.id)}">
                  <div class="stack-row-top">
                    <span><span class="mono-id">${esc(iss.code)}</span> ${esc(iss.title)}</span>
                    <span class="badge ${statusBadgeClass(iss.status)}">${esc(iss.status)}</span>
                  </div>
                </div>
              `).join("")
              : `<div style="font-size:12.5px;color:var(--text-muted)">No issues linked to this task.</div>`}
          </div>
        </div>

        <div class="form-actions" style="justify-content:space-between">
          <button type="button" class="btn btn-danger btn-sm" id="drawer-delete-item">Delete Task</button>
          <button type="button" class="btn btn-secondary btn-sm" id="drawer-edit-item">Edit All Fields</button>
        </div>
      `;

      document.getElementById("drawer-progress-range").addEventListener("input", (e) => {
        document.getElementById("drawer-progress-val").textContent = `${e.target.value}%`;
      });
      document.getElementById("drawer-progress-range").addEventListener("change", (e) => {
        updateTaskProgress(task.id, Number(e.target.value));
      });
      document.getElementById("drawer-save-notes").addEventListener("click", () => {
        task.notes = document.getElementById("drawer-notes-input").value.trim();
        task.updatedAt = nowStamp();
        commit();
        showToast("Summary notes updated.");
      });
      document.getElementById("drawer-log-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const txt = document.getElementById("drawer-new-log").value.trim();
        if (!txt) return;
        task.logs = task.logs || [];
        task.logs.unshift({ date: nowStamp(), text: txt });
        task.updatedAt = nowStamp();
        commit();
        showToast("Check-in note added.");
      });
      document.getElementById("drawer-log-issue-btn").addEventListener("click", () => {
        openIssueModal(null, { projectId: task.projectId, taskId: task.id, ownerId: task.assigneeId });
      });
      document.getElementById("drawer-edit-item").addEventListener("click", () => openTaskModal(task.id));
      document.getElementById("drawer-delete-item").addEventListener("click", () => {
        if (confirm(`Delete task ${task.code}: "${task.title}"?`)) {
          state.tasks = state.tasks.filter((t) => t.id !== task.id);
          state.issues.forEach((i) => { if (i.taskId === task.id) i.taskId = ""; });
          closeDrawer();
          commit();
          showToast("Task deleted.");
        }
      });
      return;
    }

    if (type === "issue") {
      const iss = state.issues.find((i) => i.id === id);
      if (!iss) { closeDrawer(); return; }
      const proj = projectMap.get(iss.projectId);
      const owner = memberMap.get(iss.ownerId);
      const linkedTask = iss.taskId ? state.tasks.find((t) => t.id === iss.taskId) : null;

      document.getElementById("drawer-item-id").textContent = iss.code;
      document.getElementById("drawer-title").textContent = iss.title;

      body.innerHTML = `
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <span class="badge ${statusBadgeClass(iss.status)}">${esc(iss.status)}</span>
          <span class="badge ${statusBadgeClass(iss.severity)}">${esc(iss.severity)} Severity</span>
        </div>

        <div class="entity-stats">
          <div>
            <div class="entity-stat-label">Project</div>
            <div class="entity-stat-val" style="font-size:13px">${esc(proj ? proj.name : "General")}</div>
          </div>
          <div>
            <div class="entity-stat-label">Owner</div>
            <div class="entity-stat-val" style="font-size:13px">${esc(owner ? owner.name : "Unassigned")}</div>
          </div>
          <div>
            <div class="entity-stat-label">Reported</div>
            <div class="entity-stat-val" style="font-size:13px">${esc(iss.reportedDate || "—")}</div>
          </div>
        </div>

        ${linkedTask ? `
          <div class="stack-row" data-open-drawer="task" data-id="${esc(linkedTask.id)}">
            <div class="stack-row-top">
              <span>Linked Task: <span class="mono-id">${esc(linkedTask.code)}</span> ${esc(linkedTask.title)}</span>
              <span class="badge ${statusBadgeClass(linkedTask.status)}">${esc(linkedTask.status)}</span>
            </div>
          </div>
        ` : ""}

        <div class="form-field">
          <label>Description &amp; Impact</label>
          <textarea id="drawer-issue-desc" rows="3">${esc(iss.description || "")}</textarea>
          <div style="display:flex;justify-content:flex-end;margin-top:4px">
            <button type="button" class="btn btn-secondary btn-sm" id="drawer-save-issue-desc">Save Description</button>
          </div>
        </div>

        <form id="drawer-issue-log-form" class="form-field">
          <label>Add Resolution / Investigation Note</label>
          <textarea id="drawer-issue-new-log" rows="2" placeholder="Log root cause, workaround, or resolution step..."></textarea>
          <div style="display:flex;justify-content:flex-end;margin-top:4px">
            <button type="submit" class="btn btn-primary btn-sm">Add Note</button>
          </div>
        </form>

        <div>
          <div style="font-size:12px;font-weight:700;color:var(--text-secondary);margin-bottom:6px">Update Log (${(iss.logs || []).length})</div>
          <div class="log-list">
            ${(iss.logs || []).length
              ? iss.logs.map((l) => `<div class="log-entry"><div class="log-entry-date">${esc(l.date)}</div><div class="log-entry-text">${esc(l.text)}</div></div>`).join("")
              : `<div style="font-size:12.5px;color:var(--text-muted)">No updates logged yet.</div>`}
          </div>
        </div>

        <div class="form-actions" style="justify-content:space-between">
          <button type="button" class="btn btn-danger btn-sm" id="drawer-delete-issue">Delete Issue</button>
          <button type="button" class="btn btn-secondary btn-sm" id="drawer-edit-issue">Edit All Fields</button>
        </div>
      `;

      document.getElementById("drawer-save-issue-desc").addEventListener("click", () => {
        iss.description = document.getElementById("drawer-issue-desc").value.trim();
        iss.updatedAt = nowStamp();
        commit();
        showToast("Issue description saved.");
      });
      document.getElementById("drawer-issue-log-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const txt = document.getElementById("drawer-issue-new-log").value.trim();
        if (!txt) return;
        iss.logs = iss.logs || [];
        iss.logs.unshift({ date: nowStamp(), text: txt });
        iss.updatedAt = nowStamp();
        commit();
        showToast("Issue note added.");
      });
      document.getElementById("drawer-edit-issue").addEventListener("click", () => openIssueModal(iss.id));
      document.getElementById("drawer-delete-issue").addEventListener("click", () => {
        if (confirm(`Delete issue ${iss.code}: "${iss.title}"?`)) {
          state.issues = state.issues.filter((i) => i.id !== iss.id);
          closeDrawer();
          commit();
          showToast("Issue deleted.");
        }
      });
    }
  }

  // ---- Modals ----
  function openModal(title, html) {
    document.getElementById("modal-title").textContent = title;
    document.getElementById("modal-body").innerHTML = html;
    document.getElementById("modal-backdrop").hidden = false;
  }

  function closeModal() {
    document.getElementById("modal-backdrop").hidden = true;
    document.getElementById("modal-body").innerHTML = "";
  }

  function openTaskModal(taskId = null, defaults = {}) {
    const editing = taskId ? state.tasks.find((t) => t.id === taskId) : null;
    const defaultProject = defaults.projectId || (ui.projectId !== "all" ? ui.projectId : (state.projects[0]?.id || ""));
    const defaultMember = defaults.assigneeId || (ui.memberId !== "all" ? ui.memberId : (state.members[0]?.id || ""));

    const t = editing || {
      title: "",
      projectId: defaultProject,
      assigneeId: defaultMember,
      priority: "Medium",
      status: "To Do",
      progress: 0,
      assignedDate: todayIso(),
      dueDate: shiftDays(7),
      notes: ""
    };

    openModal(editing ? `Edit ${editing.code}` : "Assign New Task", `
      <form id="task-form" class="form-grid">
        <div class="form-field full">
          <label for="tf-title">Task Title *</label>
          <input id="tf-title" required value="${esc(t.title)}" placeholder="e.g. Build weekly export API" />
        </div>
        <div class="form-field">
          <label for="tf-project">Project</label>
          <select id="tf-project">
            <option value="">Unassigned</option>
            ${state.projects.map((p) => `<option value="${esc(p.id)}" ${t.projectId === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="tf-assignee">Assign To</label>
          <select id="tf-assignee">
            <option value="">Unassigned</option>
            ${state.members.map((m) => `<option value="${esc(m.id)}" ${t.assigneeId === m.id ? "selected" : ""}>${esc(m.name)}${m.role ? ` (${esc(m.role)})` : ""}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="tf-priority">Priority</label>
          <select id="tf-priority">
            ${["Critical", "High", "Medium", "Low"].map((p) => `<option value="${p}" ${t.priority === p ? "selected" : ""}>${p}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="tf-status">Status</label>
          <select id="tf-status">
            ${TASK_STATUSES.map((s) => `<option value="${s}" ${t.status === s ? "selected" : ""}>${s}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="tf-progress">Progress (%)</label>
          <input id="tf-progress" type="number" min="0" max="100" step="5" value="${Number(t.progress) || 0}" />
        </div>
        <div class="form-field">
          <label for="tf-due">Due Date</label>
          <input id="tf-due" type="date" value="${esc(t.dueDate || "")}" />
        </div>
        <div class="form-field">
          <label for="tf-assigned">Assigned Date</label>
          <input id="tf-assigned" type="date" value="${esc(t.assignedDate || todayIso())}" />
        </div>
        <div class="form-field full">
          <label for="tf-notes">Manager Notes / Expectations</label>
          <textarea id="tf-notes" rows="3" placeholder="Acceptance criteria, blockers, or status note...">${esc(t.notes || "")}</textarea>
        </div>
        <div class="form-actions full">
          <button type="button" class="btn btn-secondary" id="tf-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${editing ? "Save Changes" : "Assign Task"}</button>
        </div>
      </form>
    `);

    document.getElementById("tf-cancel").addEventListener("click", closeModal);
    document.getElementById("tf-status").addEventListener("change", (e) => {
      if (e.target.value === "Done") document.getElementById("tf-progress").value = 100;
    });
    document.getElementById("task-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const title = document.getElementById("tf-title").value.trim();
      if (!title) return;
      let progress = Math.max(0, Math.min(100, Number(document.getElementById("tf-progress").value) || 0));
      let status = document.getElementById("tf-status").value;
      if (status === "Done") progress = 100;
      else if (progress === 100 && status !== "Done") status = "Done";

      const payload = {
        title,
        projectId: document.getElementById("tf-project").value,
        assigneeId: document.getElementById("tf-assignee").value,
        priority: document.getElementById("tf-priority").value,
        status,
        progress,
        assignedDate: document.getElementById("tf-assigned").value,
        dueDate: document.getElementById("tf-due").value,
        notes: document.getElementById("tf-notes").value.trim(),
        updatedAt: nowStamp()
      };

      if (editing) {
        Object.assign(editing, payload);
        showToast(`Updated ${editing.code}`);
      } else {
        const seq = state.meta.nextTaskSeq++;
        const code = `TSK-${String(seq).padStart(3, "0")}`;
        state.tasks.unshift({ id: uid("tsk"), code, logs: [], ...payload });
        showToast(`Assigned ${code}`);
      }
      closeModal();
      commit();
    });
  }

  function openIssueModal(issueId = null, defaults = {}) {
    const editing = issueId ? state.issues.find((i) => i.id === issueId) : null;
    const iss = editing || {
      title: "",
      projectId: defaults.projectId || (ui.projectId !== "all" ? ui.projectId : (state.projects[0]?.id || "")),
      taskId: defaults.taskId || "",
      severity: "High",
      status: "Open",
      ownerId: defaults.ownerId || (ui.memberId !== "all" ? ui.memberId : (state.members[0]?.id || "")),
      reportedDate: todayIso(),
      resolvedDate: "",
      description: ""
    };

    openModal(editing ? `Edit ${editing.code}` : "Log Issue / Blocker", `
      <form id="issue-form" class="form-grid">
        <div class="form-field full">
          <label for="if-title">Issue Title *</label>
          <input id="if-title" required value="${esc(iss.title)}" placeholder="e.g. Staging database connection timeout" />
        </div>
        <div class="form-field">
          <label for="if-project">Project</label>
          <select id="if-project">
            <option value="">General</option>
            ${state.projects.map((p) => `<option value="${esc(p.id)}" ${iss.projectId === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="if-task">Linked Task (Optional)</label>
          <select id="if-task">
            <option value="">None</option>
            ${state.tasks.map((t) => `<option value="${esc(t.id)}" ${iss.taskId === t.id ? "selected" : ""}>${esc(t.code)}: ${esc(t.title)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="if-severity">Severity</label>
          <select id="if-severity">
            ${["Blocker", "High", "Medium", "Low"].map((s) => `<option value="${s}" ${iss.severity === s ? "selected" : ""}>${s}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="if-status">Status</label>
          <select id="if-status">
            ${["Open", "Investigating", "Resolved"].map((s) => `<option value="${s}" ${iss.status === s ? "selected" : ""}>${s}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="if-owner">Owner</label>
          <select id="if-owner">
            <option value="">Unassigned</option>
            ${state.members.map((m) => `<option value="${esc(m.id)}" ${iss.ownerId === m.id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="if-reported">Reported Date</label>
          <input id="if-reported" type="date" value="${esc(iss.reportedDate || todayIso())}" />
        </div>
        <div class="form-field full">
          <label for="if-desc">Description, Impact &amp; Action Plan</label>
          <textarea id="if-desc" rows="3" placeholder="What is blocked, who is affected, and next step...">${esc(iss.description || "")}</textarea>
        </div>
        <div class="form-actions full">
          <button type="button" class="btn btn-secondary" id="if-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${editing ? "Save Issue" : "Log Issue"}</button>
        </div>
      </form>
    `);

    document.getElementById("if-cancel").addEventListener("click", closeModal);
    document.getElementById("issue-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const title = document.getElementById("if-title").value.trim();
      if (!title) return;
      const status = document.getElementById("if-status").value;
      const payload = {
        title,
        projectId: document.getElementById("if-project").value,
        taskId: document.getElementById("if-task").value,
        severity: document.getElementById("if-severity").value,
        status,
        ownerId: document.getElementById("if-owner").value,
        reportedDate: document.getElementById("if-reported").value,
        resolvedDate: status === "Resolved" ? (iss.resolvedDate || todayIso()) : "",
        description: document.getElementById("if-desc").value.trim(),
        updatedAt: nowStamp()
      };

      if (editing) {
        Object.assign(editing, payload);
        showToast(`Updated ${editing.code}`);
      } else {
        const seq = state.meta.nextIssueSeq++;
        const code = `ISS-${String(seq).padStart(3, "0")}`;
        state.issues.unshift({ id: uid("iss"), code, logs: [], ...payload });
        showToast(`Logged ${code}`);
      }
      closeModal();
      commit();
    });
  }

  function openProjectModal(projectId = null) {
    const editing = projectId ? state.projects.find((p) => p.id === projectId) : null;
    const p = editing || {
      name: "",
      status: "Active",
      leadId: state.members[0]?.id || "",
      targetDate: shiftDays(30),
      color: COLORS[state.projects.length % COLORS.length],
      description: ""
    };

    openModal(editing ? "Edit Project" : "New Project", `
      <form id="project-form" class="form-grid">
        <div class="form-field full">
          <label for="pf-name">Project Name *</label>
          <input id="pf-name" required value="${esc(p.name)}" placeholder="e.g. Platform Launch" />
        </div>
        <div class="form-field">
          <label for="pf-status">Status</label>
          <select id="pf-status">
            ${["Active", "At Risk", "On Hold", "Completed"].map((s) => `<option value="${s}" ${p.status === s ? "selected" : ""}>${s}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="pf-lead">Project Lead</label>
          <select id="pf-lead">
            <option value="">Unassigned</option>
            ${state.members.map((m) => `<option value="${esc(m.id)}" ${p.leadId === m.id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="pf-target">Target Date</label>
          <input id="pf-target" type="date" value="${esc(p.targetDate || "")}" />
        </div>
        <div class="form-field">
          <label for="pf-color">Tag Color</label>
          <input id="pf-color" type="color" value="${esc(p.color || "#6366f1")}" style="height:38px;padding:3px" />
        </div>
        <div class="form-field full">
          <label for="pf-desc">Description</label>
          <textarea id="pf-desc" rows="3" placeholder="Scope, goal, or key milestones...">${esc(p.description || "")}</textarea>
        </div>
        <div class="form-actions full" style="justify-content:${editing ? "space-between" : "flex-end"}">
          ${editing ? `<button type="button" class="btn btn-danger btn-sm" id="pf-delete">Delete Project</button>` : ""}
          <div style="display:flex;gap:8px">
            <button type="button" class="btn btn-secondary" id="pf-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">${editing ? "Save Project" : "Create Project"}</button>
          </div>
        </div>
      </form>
    `);

    document.getElementById("pf-cancel").addEventListener("click", closeModal);
    if (editing) {
      document.getElementById("pf-delete").addEventListener("click", () => {
        if (confirm(`Delete project "${editing.name}"? Linked tasks will remain as Unassigned.`)) {
          state.projects = state.projects.filter((x) => x.id !== editing.id);
          state.tasks.forEach((t) => { if (t.projectId === editing.id) t.projectId = ""; });
          state.issues.forEach((i) => { if (i.projectId === editing.id) i.projectId = ""; });
          state.checkins.forEach((c) => { if (c.projectId === editing.id) c.projectId = ""; });
          closeModal();
          commit();
          showToast("Project deleted.");
        }
      });
    }
    document.getElementById("project-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const name = document.getElementById("pf-name").value.trim();
      if (!name) return;
      const payload = {
        name,
        status: document.getElementById("pf-status").value,
        leadId: document.getElementById("pf-lead").value,
        targetDate: document.getElementById("pf-target").value,
        color: document.getElementById("pf-color").value,
        description: document.getElementById("pf-desc").value.trim()
      };
      if (editing) {
        Object.assign(editing, payload);
        showToast("Project updated.");
      } else {
        state.projects.push({ id: uid("proj"), ...payload });
        showToast("Project created.");
      }
      closeModal();
      commit();
    });
  }

  function openMemberModal(memberId = null) {
    const editing = memberId ? state.members.find((m) => m.id === memberId) : null;
    const m = editing || {
      name: "",
      role: "",
      contact: "",
      availability: "Available",
      capacity: 5,
      skills: "",
      color: COLORS[state.members.length % COLORS.length],
      notes: ""
    };

    openModal(editing ? "Edit Team Member" : "Add Team Member", `
      <form id="member-form" class="form-grid">
        <div class="form-field">
          <label for="mf-name">Full Name *</label>
          <input id="mf-name" required value="${esc(m.name)}" placeholder="Enter member name" />
        </div>
        <div class="form-field">
          <label for="mf-role">Role / Title</label>
          <input id="mf-role" value="${esc(m.role || "")}" placeholder="e.g. Backend Engineer" />
        </div>
        <div class="form-field">
          <label for="mf-contact">Email or Handle</label>
          <input id="mf-contact" value="${esc(m.contact || "")}" placeholder="Optional contact info" />
        </div>
        <div class="form-field">
          <label for="mf-avail">Availability</label>
          <select id="mf-avail">
            ${["Available", "Focused", "Busy", "On Leave"].map((s) => `<option value="${s}" ${m.availability === s ? "selected" : ""}>${s}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="mf-cap">Task Capacity Target</label>
          <input id="mf-cap" type="number" min="1" max="30" value="${Number(m.capacity) || 5}" />
        </div>
        <div class="form-field">
          <label for="mf-color">Avatar Color</label>
          <input id="mf-color" type="color" value="${esc(m.color || "#6366f1")}" style="height:38px;padding:3px" />
        </div>
        <div class="form-field full">
          <label for="mf-skills">Skills / Focus Areas (comma-separated)</label>
          <input id="mf-skills" value="${esc(m.skills || "")}" placeholder="e.g. APIs, UI, QA" />
        </div>
        <div class="form-field full">
          <label for="mf-notes">Manager Notes</label>
          <textarea id="mf-notes" rows="2">${esc(m.notes || "")}</textarea>
        </div>
        <div class="form-actions full" style="justify-content:${editing ? "space-between" : "flex-end"}">
          ${editing ? `<button type="button" class="btn btn-danger btn-sm" id="mf-delete">Remove Member</button>` : ""}
          <div style="display:flex;gap:8px">
            <button type="button" class="btn btn-secondary" id="mf-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">${editing ? "Save Member" : "Add Member"}</button>
          </div>
        </div>
      </form>
    `);

    document.getElementById("mf-cancel").addEventListener("click", closeModal);
    if (editing) {
      document.getElementById("mf-delete").addEventListener("click", () => {
        if (confirm(`Remove "${editing.name}" from roster? Their tasks will become Unassigned.`)) {
          state.members = state.members.filter((x) => x.id !== editing.id);
          state.tasks.forEach((t) => { if (t.assigneeId === editing.id) t.assigneeId = ""; });
          state.issues.forEach((i) => { if (i.ownerId === editing.id) i.ownerId = ""; });
          state.checkins.forEach((c) => { if (c.memberId === editing.id) c.memberId = ""; });
          closeModal();
          commit();
          showToast("Team member removed.");
        }
      });
    }
    document.getElementById("member-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const name = document.getElementById("mf-name").value.trim();
      if (!name) return;
      const payload = {
        name,
        role: document.getElementById("mf-role").value.trim(),
        contact: document.getElementById("mf-contact").value.trim(),
        availability: document.getElementById("mf-avail").value,
        capacity: Math.max(1, Number(document.getElementById("mf-cap").value) || 5),
        skills: document.getElementById("mf-skills").value.trim(),
        color: document.getElementById("mf-color").value,
        notes: document.getElementById("mf-notes").value.trim()
      };
      if (editing) {
        Object.assign(editing, payload);
        showToast("Team member updated.");
      } else {
        state.members.push({ id: uid("mem"), ...payload });
        showToast("Team member added.");
      }
      closeModal();
      commit();
    });
  }

  function openCheckinModal(checkinId = null) {
    const editing = checkinId ? state.checkins.find((c) => c.id === checkinId) : null;
    const c = editing || {
      date: todayIso(),
      type: "1:1",
      memberId: ui.memberId !== "all" ? ui.memberId : "",
      projectId: ui.projectId !== "all" ? ui.projectId : "",
      summary: "",
      nextAction: ""
    };

    openModal(editing ? `Edit ${editing.code}` : "New 1:1 / Team Log", `
      <form id="checkin-form" class="form-grid">
        <div class="form-field">
          <label for="cf-type">Log Type</label>
          <select id="cf-type">
            ${["1:1", "Standup", "Blocker", "Feedback"].map((t) => `<option value="${t}" ${c.type === t ? "selected" : ""}>${t}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="cf-date">Date</label>
          <input id="cf-date" type="date" value="${esc(c.date || todayIso())}" />
        </div>
        <div class="form-field">
          <label for="cf-member">Team Member</label>
          <select id="cf-member">
            <option value="">Whole Team</option>
            ${state.members.map((m) => `<option value="${esc(m.id)}" ${c.memberId === m.id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="cf-project">Project (Optional)</label>
          <select id="cf-project">
            <option value="">General</option>
            ${state.projects.map((p) => `<option value="${esc(p.id)}" ${c.projectId === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field full">
          <label for="cf-summary">Summary / Discussion Notes *</label>
          <textarea id="cf-summary" required rows="3" placeholder="Wins, progress updates, concerns, or 1:1 notes...">${esc(c.summary || "")}</textarea>
        </div>
        <div class="form-field full">
          <label for="cf-next">Follow-Up / Next Action</label>
          <input id="cf-next" value="${esc(c.nextAction || "")}" placeholder="e.g. Unblock API access by Thursday" />
        </div>
        <div class="form-actions full">
          <button type="button" class="btn btn-secondary" id="cf-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${editing ? "Save Log" : "Save Team Log"}</button>
        </div>
      </form>
    `);

    document.getElementById("cf-cancel").addEventListener("click", closeModal);
    document.getElementById("checkin-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const summary = document.getElementById("cf-summary").value.trim();
      if (!summary) return;
      const payload = {
        type: document.getElementById("cf-type").value,
        date: document.getElementById("cf-date").value || todayIso(),
        memberId: document.getElementById("cf-member").value,
        projectId: document.getElementById("cf-project").value,
        summary,
        nextAction: document.getElementById("cf-next").value.trim()
      };
      if (editing) {
        Object.assign(editing, payload);
        showToast(`Updated ${editing.code}`);
      } else {
        const seq = state.meta.nextLogSeq++;
        const code = `LOG-${String(seq).padStart(3, "0")}`;
        state.checkins.unshift({ id: uid("log"), code, ...payload });
        showToast(`Saved ${code}`);
      }
      closeModal();
      commit();
    });
  }

  function openExportModal() {
    const filteredTasks = getFilteredTasks();
    const filteredIssues = getFilteredIssues();
    const filteredCheckins = getFilteredCheckins();
    const filterDesc = buildFilterSummary();

    openModal("Extract Sheet & Backups", `
      <div class="export-option-card">
        <div>
          <h3>Full lightbrigade's logs Workbook (.xlsx)</h3>
          <p>5 formatted sheets: <strong>Executive Summary</strong>, <strong>Tasks &amp; Progress</strong> (${state.tasks.length}), <strong>Issues &amp; Blockers</strong> (${state.issues.length}), <strong>1-1 &amp; Team Logs</strong> (${state.checkins.length}), and <strong>Projects &amp; Team</strong>.</p>
        </div>
        <button type="button" class="btn btn-primary" id="exp-full-xlsx">Download .xlsx</button>
      </div>

      <div class="export-option-card">
        <div>
          <h3>Filtered View Workbook (.xlsx)</h3>
          <p>Exports current scope (<strong>${esc(filterDesc)}</strong>) — ${filteredTasks.length} tasks, ${filteredIssues.length} issues, ${filteredCheckins.length} team logs.</p>
        </div>
        <button type="button" class="btn btn-secondary" id="exp-filtered-xlsx">Download Filtered</button>
      </div>

      <div class="export-option-card">
        <div>
          <h3>Tasks &amp; Progress (.csv)</h3>
          <p>Clean UTF-8 CSV (${filteredTasks.length} filtered tasks) ready for Excel or Google Sheets.</p>
        </div>
        <button type="button" class="btn btn-secondary" id="exp-tasks-csv">Download CSV</button>
      </div>

      <div class="export-option-card">
        <div>
          <h3>Issues &amp; Blockers (.csv)</h3>
          <p>Clean UTF-8 CSV (${filteredIssues.length} filtered issues) with severity, owner, and notes.</p>
        </div>
        <button type="button" class="btn btn-secondary" id="exp-issues-csv">Download CSV</button>
      </div>

      <div class="export-option-card">
        <div>
          <h3>Full Workspace Backup (.json)</h3>
          <p>Portable JSON snapshot of all tasks, logs, issues, projects, and team members.</p>
        </div>
        <button type="button" class="btn btn-secondary" id="exp-json">Download JSON</button>
      </div>
    `);

    document.getElementById("exp-full-xlsx").addEventListener("click", () => {
      exportFullWorkbook();
      closeModal();
    });
    document.getElementById("exp-filtered-xlsx").addEventListener("click", () => {
      exportFilteredWorkbook();
      closeModal();
    });
    document.getElementById("exp-tasks-csv").addEventListener("click", () => {
      const f = window.PulseExporter.exportTasksCsv({
        projects: state.projects,
        members: state.members,
        tasks: filteredTasks,
        issues: state.issues
      });
      showToast(`Exported ${f}`);
      closeModal();
    });
    document.getElementById("exp-issues-csv").addEventListener("click", () => {
      const f = window.PulseExporter.exportIssuesCsv({
        projects: state.projects,
        members: state.members,
        tasks: state.tasks,
        issues: filteredIssues
      });
      showToast(`Exported ${f}`);
      closeModal();
    });
    document.getElementById("exp-json").addEventListener("click", () => {
      downloadJsonBackup();
      closeModal();
    });
  }

  function buildFilterSummary() {
    const parts = [];
    if (ui.projectId !== "all") {
      const p = state.projects.find((x) => x.id === ui.projectId);
      if (p) parts.push(`Project: ${p.name}`);
    }
    if (ui.memberId !== "all") {
      const m = state.members.find((x) => x.id === ui.memberId);
      if (m) parts.push(`Member: ${m.name}`);
    }
    if (ui.taskStatus !== "all") parts.push(`Status: ${ui.taskStatus}`);
    if (ui.taskPriority !== "all") parts.push(`Priority: ${ui.taskPriority}`);
    if (ui.taskOverdueOnly) parts.push("Overdue Only");
    if (ui.search.trim()) parts.push(`Search: "${ui.search.trim()}"`);
    return parts.length ? parts.join(" · ") : "All Records";
  }

  function exportFullWorkbook() {
    const filename = window.PulseExporter.exportWorkbook({
      projects: state.projects,
      members: state.members,
      tasks: state.tasks,
      issues: state.issues,
      checkins: state.checkins,
      filterSummary: "Full Workspace (All Records)"
    });
    showToast(`Exported ${filename}`);
  }

  function exportFilteredWorkbook() {
    const filename = window.PulseExporter.exportWorkbook({
      projects: getScopedProjects(),
      members: getScopedMembers(),
      tasks: getFilteredTasks(),
      issues: getFilteredIssues(),
      checkins: getFilteredCheckins(),
      filterSummary: buildFilterSummary()
    });
    showToast(`Exported ${filename}`);
  }

  function downloadJsonBackup() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Lightbrigades_Logs_Backup_${todayIso()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1200);
    showToast("JSON backup downloaded.");
  }

  // ---- Mutations ----
  function updateTaskProgress(taskId, pct) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    task.progress = Math.max(0, Math.min(100, pct));
    if (task.progress === 100 && task.status !== "Done") {
      task.status = "Done";
    } else if (task.progress > 0 && task.progress < 100 && task.status === "To Do") {
      task.status = "In Progress";
    }
    task.updatedAt = nowStamp();
    commit();
  }

  function switchView(viewName) {
    ui.view = viewName;
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });
    document.querySelectorAll(".view").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `view-${viewName}`);
    });
    document.getElementById("sidebar").classList.remove("open");
    window.scrollTo(0, 0);
    renderAll();
  }

  // ---- Events ----
  function initEvents() {
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    document.getElementById("mobile-menu-btn").addEventListener("click", () => {
      document.getElementById("sidebar").classList.toggle("open");
    });

    document.getElementById("theme-toggle").addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme") || "dark";
      applyTheme(cur === "dark" ? "light" : "dark");
    });

    document.getElementById("global-search").addEventListener("input", (e) => {
      ui.search = e.target.value;
      renderAll();
    });
    document.getElementById("global-project-filter").addEventListener("change", (e) => {
      ui.projectId = e.target.value;
      renderAll();
    });
    document.getElementById("global-member-filter").addEventListener("change", (e) => {
      ui.memberId = e.target.value;
      renderAll();
    });

    // Tasks mode toggle (Table vs Board)
    document.querySelectorAll("[data-task-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        ui.taskMode = btn.dataset.taskMode;
        renderTasks();
      });
    });

    document.getElementById("task-status-pills").addEventListener("click", (e) => {
      const pill = e.target.closest(".pill");
      if (!pill) return;
      ui.taskStatus = pill.dataset.status;
      document.querySelectorAll("#task-status-pills .pill").forEach((p) => p.classList.toggle("active", p === pill));
      renderTasks();
    });
    document.getElementById("task-priority-filter").addEventListener("change", (e) => {
      ui.taskPriority = e.target.value;
      renderTasks();
    });
    document.getElementById("task-overdue-only").addEventListener("change", (e) => {
      ui.taskOverdueOnly = e.target.checked;
      renderTasks();
    });
    document.getElementById("task-sort").addEventListener("change", (e) => {
      ui.taskSort = e.target.value;
      renderTasks();
    });

    document.getElementById("issue-status-pills").addEventListener("click", (e) => {
      const pill = e.target.closest(".pill");
      if (!pill) return;
      ui.issueStatus = pill.dataset.status;
      document.querySelectorAll("#issue-status-pills .pill").forEach((p) => p.classList.toggle("active", p === pill));
      renderIssues();
    });
    document.getElementById("issue-severity-filter").addEventListener("change", (e) => {
      ui.issueSeverity = e.target.value;
      renderIssues();
    });
    document.getElementById("checkin-type-filter").addEventListener("change", (e) => {
      ui.checkinType = e.target.value;
      renderCheckins();
    });

    // Action Buttons
    document.getElementById("btn-new-task").addEventListener("click", () => openTaskModal());
    document.getElementById("tasks-add-btn").addEventListener("click", () => openTaskModal());
    document.getElementById("tasks-empty-add").addEventListener("click", () => openTaskModal());
    document.getElementById("workload-add-task-btn").addEventListener("click", () => openTaskModal());
    document.getElementById("btn-new-issue").addEventListener("click", () => openIssueModal());
    document.getElementById("issues-add-btn").addEventListener("click", () => openIssueModal());
    document.getElementById("issues-empty-add").addEventListener("click", () => openIssueModal());
    document.getElementById("projects-add-btn").addEventListener("click", () => openProjectModal());
    document.getElementById("team-add-btn").addEventListener("click", () => openMemberModal());
    document.getElementById("btn-new-checkin").addEventListener("click", () => openCheckinModal());
    document.getElementById("checkins-add-btn").addEventListener("click", () => openCheckinModal());

    // Exports & Backups
    document.getElementById("sidebar-export-xlsx").addEventListener("click", exportFullWorkbook);
    document.getElementById("tasks-export-xlsx").addEventListener("click", exportFilteredWorkbook);
    document.getElementById("tasks-export-csv").addEventListener("click", () => {
      const f = window.PulseExporter.exportTasksCsv({
        projects: state.projects,
        members: state.members,
        tasks: getFilteredTasks(),
        issues: state.issues
      });
      showToast(`Exported ${f}`);
    });
    document.getElementById("issues-export-csv").addEventListener("click", () => {
      const f = window.PulseExporter.exportIssuesCsv({
        projects: state.projects,
        members: state.members,
        tasks: state.tasks,
        issues: getFilteredIssues()
      });
      showToast(`Exported ${f}`);
    });
    document.getElementById("open-export-modal").addEventListener("click", openExportModal);
    document.getElementById("btn-backup-json").addEventListener("click", downloadJsonBackup);

    const restoreInput = document.getElementById("restore-file-input");
    document.getElementById("btn-restore-json").addEventListener("click", () => restoreInput.click());
    restoreInput.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!Array.isArray(parsed.tasks) || !Array.isArray(parsed.projects) || !Array.isArray(parsed.members)) {
            throw new Error("Invalid backup file structure");
          }
          state = parsed;
          state.issues = Array.isArray(state.issues) ? state.issues : [];
          state.checkins = Array.isArray(state.checkins) ? state.checkins : [];
          state.meta = state.meta || {
            nextTaskSeq: state.tasks.length + 1,
            nextIssueSeq: state.issues.length + 1,
            nextLogSeq: state.checkins.length + 1
          };
          commit();
          showToast("Backup restored successfully.");
        } catch (err) {
          alert("Could not restore JSON backup: " + err.message);
        } finally {
          restoreInput.value = "";
        }
      };
      reader.readAsText(file);
    });

    document.getElementById("btn-reset-all").addEventListener("click", () => {
      if (confirm("Reset all workspace data (tasks, issues, projects, team, and logs) to empty?")) {
        state = createEmptyState();
        commit();
        showToast("Workspace reset to empty.");
      }
    });

    // Modal & Drawer Close
    document.getElementById("modal-close").addEventListener("click", closeModal);
    document.getElementById("modal-backdrop").addEventListener("click", (e) => {
      if (e.target === document.getElementById("modal-backdrop")) closeModal();
    });
    document.getElementById("drawer-close").addEventListener("click", closeDrawer);
    document.getElementById("drawer-backdrop").addEventListener("click", closeDrawer);

    // Delegated Clicks
    document.addEventListener("click", (e) => {
      const goto = e.target.closest("[data-goto]");
      if (goto) { switchView(goto.dataset.goto); return; }

      const drawerTrigger = e.target.closest("[data-open-drawer]");
      if (drawerTrigger) { openDrawer(drawerTrigger.dataset.openDrawer, drawerTrigger.dataset.id); return; }

      const assignMem = e.target.closest("[data-assign-to-member]");
      if (assignMem) { openTaskModal(null, { assigneeId: assignMem.dataset.assignToMember }); return; }

      const editTaskBtn = e.target.closest("[data-edit-task]");
      if (editTaskBtn) { openTaskModal(editTaskBtn.dataset.editTask); return; }

      const editIssueBtn = e.target.closest("[data-edit-issue]");
      if (editIssueBtn) { openIssueModal(editIssueBtn.dataset.editIssue); return; }

      const editProjBtn = e.target.closest("[data-edit-project]");
      if (editProjBtn) { openProjectModal(editProjBtn.dataset.editProject); return; }

      const editMemBtn = e.target.closest("[data-edit-member]");
      if (editMemBtn) { openMemberModal(editMemBtn.dataset.editMember); return; }

      const editCheckinBtn = e.target.closest("[data-edit-checkin]");
      if (editCheckinBtn) { openCheckinModal(editCheckinBtn.dataset.editCheckin); return; }

      const delCheckinBtn = e.target.closest("[data-delete-checkin]");
      if (delCheckinBtn) {
        const id = delCheckinBtn.dataset.deleteCheckin;
        if (confirm("Delete this team log entry?")) {
          state.checkins = state.checkins.filter((c) => c.id !== id);
          commit();
          showToast("Log entry deleted.");
        }
        return;
      }

      const filterProj = e.target.closest("[data-filter-project]");
      if (filterProj) { ui.projectId = filterProj.dataset.filterProject; switchView("tasks"); return; }

      const filterMem = e.target.closest("[data-filter-member]");
      if (filterMem) { ui.memberId = filterMem.dataset.filterMember; switchView("tasks"); return; }

      const quickPctBtn = e.target.closest("[data-quick-pct]");
      if (quickPctBtn) { updateTaskProgress(quickPctBtn.dataset.taskId, Number(quickPctBtn.dataset.quickPct)); }
    });

    // Delegated Changes
    document.addEventListener("change", (e) => {
      const taskStatusSel = e.target.closest("[data-inline-task-status]");
      if (taskStatusSel) {
        const task = state.tasks.find((t) => t.id === taskStatusSel.dataset.inlineTaskStatus);
        if (!task) return;
        task.status = taskStatusSel.value;
        if (task.status === "Done") task.progress = 100;
        task.updatedAt = nowStamp();
        commit();
        return;
      }

      const taskRange = e.target.closest("[data-inline-task-progress]");
      if (taskRange) {
        updateTaskProgress(taskRange.dataset.inlineTaskProgress, Number(taskRange.value));
        return;
      }

      const reassignSel = e.target.closest("[data-reassign-task]");
      if (reassignSel) {
        const task = state.tasks.find((t) => t.id === reassignSel.dataset.reassignTask);
        if (!task) return;
        task.assigneeId = reassignSel.value;
        task.updatedAt = nowStamp();
        commit();
        showToast(`Reassigned ${task.code}`);
        return;
      }

      const issueStatusSel = e.target.closest("[data-inline-issue-status]");
      if (issueStatusSel) {
        const iss = state.issues.find((i) => i.id === issueStatusSel.dataset.inlineIssueStatus);
        if (!iss) return;
        iss.status = issueStatusSel.value;
        iss.resolvedDate = iss.status === "Resolved" ? (iss.resolvedDate || todayIso()) : "";
        iss.updatedAt = nowStamp();
        commit();
      }
    });

    document.addEventListener("input", (e) => {
      const taskRange = e.target.closest("[data-inline-task-progress]");
      if (taskRange) {
        const pctSpan = taskRange.parentElement?.querySelector(".progress-pct");
        if (pctSpan) pctSpan.textContent = `${taskRange.value}%`;
      }
    });

    // Keyboard Shortcuts
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!document.getElementById("modal-backdrop").hidden) closeModal();
        else if (ui.drawerItem) closeDrawer();
        return;
      }
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === "/") {
        e.preventDefault();
        document.getElementById("global-search").focus();
      } else if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        openTaskModal();
      } else if (e.key.toLowerCase() === "i") {
        e.preventDefault();
        openIssueModal();
      }
    });
  }

  initEvents();
  renderAll();
})();
