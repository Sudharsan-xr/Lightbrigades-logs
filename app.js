(function () {
  "use strict";

  const STORAGE_KEY = "lightbrigades_logs_v1";
  const THEME_KEY = "lightbrigades_theme_v1";
  const COLORS = ["#6366f1", "#06b6d4", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6"];
  const TASK_STATUSES = ["To Do", "In Progress", "Review", "Blocked", "Done"];
  const EOD_STATUSES = ["Pending", "Completed", "Carry Over", "Blocked"];
  const LIFECYCLE_STAGES = [
    "Planning",
    "Design",
    "Development",
    "Code Review",
    "QA / Testing",
    "Staging",
    "Deployed"
  ];

  const ui = {
    view: "overview",
    selectedProjectId: null,
    selectedMemberId: null,
    dailyDate: todayIso(),
    taskMode: "table", // 'table' | 'board'
    search: "",
    projectId: "all",
    memberId: "all",
    taskStatus: "all",
    taskScope: "all", // 'all' | 'today' | 'separate' | 'project'
    taskPriority: "all",
    taskOverdueOnly: false,
    taskSort: "taskDateDesc",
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

  function shiftDate(baseIso, days) {
    const parts = String(baseIso || todayIso()).split("-").map(Number);
    const d = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
    d.setDate(d.getDate() + days);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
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

  function getTaskAssignees(task) {
    if (Array.isArray(task.assigneeIds) && task.assigneeIds.length) return task.assigneeIds.filter(Boolean);
    return task.assigneeId ? [task.assigneeId] : [];
  }

  function taskMatchesMember(task, memberId) {
    return getTaskAssignees(task).includes(memberId);
  }

  function isOverdue(task) {
    return Boolean(task.dueDate && task.status !== "Done" && task.eodStatus !== "Completed" && task.dueDate < todayIso());
  }

  function isTaskCompleted(task) {
    return task.status === "Done" || task.eodStatus === "Completed";
  }

  function getTaskDate(task) {
    return task.taskDate || task.assignedDate || todayIso();
  }

  function getTaskEod(task) {
    if (task.eodStatus) return task.eodStatus;
    if (task.status === "Done") return "Completed";
    if (task.status === "Blocked") return "Blocked";
    return "Pending";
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
        nextModSeq: 1,
        updatedAt: nowStamp()
      },
      members: [],
      projects: [],
      modules: [],
      tasks: [],
      issues: [],
      checkins: []
    };
  }

  function normalizeState(raw) {
    const s = raw || createEmptyState();
    s.members = Array.isArray(s.members) ? s.members.map((m) => ({
      ...m,
      detailCards: Array.isArray(m.detailCards) ? m.detailCards : []
    })) : [];
    s.projects = Array.isArray(s.projects) ? s.projects : [];
    s.modules = Array.isArray(s.modules) ? s.modules.map((m) => ({
      ...m,
      stage: LIFECYCLE_STAGES.includes(m.stage) ? m.stage : "Planning",
      assigneeIds: Array.isArray(m.assigneeIds) ? m.assigneeIds.filter(Boolean) : []
    })) : [];
    s.tasks = Array.isArray(s.tasks) ? s.tasks.map((t) => {
      const assigneeIds = Array.isArray(t.assigneeIds)
        ? t.assigneeIds.filter(Boolean)
        : (t.assigneeId ? [t.assigneeId] : []);
      return {
        ...t,
        moduleId: t.moduleId || "",
        assigneeIds,
        assigneeId: assigneeIds[0] || "",
        taskDate: t.taskDate || t.assignedDate || todayIso(),
        eodStatus: t.eodStatus || (t.status === "Done" ? "Completed" : t.status === "Blocked" ? "Blocked" : "Pending"),
        eodNote: t.eodNote || ""
      };
    }) : [];
    s.issues = Array.isArray(s.issues) ? s.issues : [];
    s.checkins = Array.isArray(s.checkins) ? s.checkins : [];
    s.meta = s.meta || {};
    s.meta.nextTaskSeq = s.meta.nextTaskSeq || s.tasks.length + 1;
    s.meta.nextIssueSeq = s.meta.nextIssueSeq || s.issues.length + 1;
    s.meta.nextLogSeq = s.meta.nextLogSeq || s.checkins.length + 1;
    s.meta.nextModSeq = s.meta.nextModSeq || s.modules.length + 1;
    return s;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.tasks) && Array.isArray(parsed.projects)) {
          return normalizeState(parsed);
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
  function getDailyTasks(dateStr = ui.dailyDate) {
    const q = ui.search.trim().toLowerCase();
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const moduleMap = new Map(state.modules.map((m) => [m.id, m]));
    const memberMap = new Map(state.members.map((m) => [m.id, m]));

    return state.tasks.filter((t) => {
      if (getTaskDate(t) !== dateStr) return false;
      if (ui.projectId !== "all" && t.projectId !== ui.projectId) return false;
      if (ui.memberId !== "all" && !taskMatchesMember(t, ui.memberId)) return false;
      if (q) {
        const projName = projectMap.get(t.projectId)?.name || "Separate Task";
        const modName = moduleMap.get(t.moduleId)?.name || "";
        const memNames = getTaskAssignees(t).map((id) => memberMap.get(id)?.name || "").join(" ");
        const haystack = `${t.code} ${t.title} ${t.notes || ""} ${t.eodNote || ""} ${projName} ${modName} ${memNames}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority));
  }

  function getFilteredTasks() {
    const q = ui.search.trim().toLowerCase();
    const today = todayIso();
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const moduleMap = new Map(state.modules.map((m) => [m.id, m]));
    const memberMap = new Map(state.members.map((m) => [m.id, m]));

    const filtered = state.tasks.filter((t) => {
      if (ui.projectId !== "all" && t.projectId !== ui.projectId) return false;
      if (ui.memberId !== "all" && !taskMatchesMember(t, ui.memberId)) return false;
      if (ui.taskStatus !== "all" && t.status !== ui.taskStatus) return false;
      if (ui.taskPriority !== "all" && t.priority !== ui.taskPriority) return false;
      if (ui.taskScope === "today" && getTaskDate(t) !== today) return false;
      if (ui.taskScope === "separate" && t.projectId) return false;
      if (ui.taskScope === "project" && !t.projectId) return false;
      if (ui.taskOverdueOnly && !isOverdue(t)) return false;
      if (q) {
        const projName = projectMap.get(t.projectId)?.name || "Separate Task";
        const modName = moduleMap.get(t.moduleId)?.name || "";
        const memNames = getTaskAssignees(t).map((id) => memberMap.get(id)?.name || "").join(" ");
        const logText = (t.logs || []).map((l) => l.text).join(" ");
        const haystack = `${t.code} ${t.title} ${t.notes || ""} ${t.eodNote || ""} ${projName} ${modName} ${memNames} ${logText}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (ui.taskSort === "dueDate") {
        return (a.dueDate || "9999-12-31").localeCompare(b.dueDate || "9999-12-31");
      }
      if (ui.taskSort === "priority") return priorityRank(a.priority) - priorityRank(b.priority);
      if (ui.taskSort === "updated") return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
      return getTaskDate(b).localeCompare(getTaskDate(a));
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

  function getScopedModules() {
    return ui.projectId === "all" ? state.modules : state.modules.filter((m) => m.projectId === ui.projectId);
  }

  function getScopedMembers() {
    return ui.memberId === "all" ? state.members : state.members.filter((m) => m.id === ui.memberId);
  }

  // ---- Badge & Render Helpers ----
  function statusBadgeClass(status) {
    switch (status) {
      case "Done":
      case "Completed":
      case "Resolved":
      case "Active":
      case "Available":
      case "Feedback":
      case "Deployed":
        return "badge-success";
      case "In Progress":
      case "Investigating":
      case "Focused":
      case "1:1":
      case "Standup":
      case "Development":
        return "badge-info";
      case "Review":
      case "Code Review":
      case "QA / Testing":
      case "Staging":
      case "Carry Over":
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

  function selectEodClass(eod) {
    return "eod-" + String(eod || "Pending").toLowerCase().replace(/\s+/g, "-");
  }

  function progressBarClass(ratioPct, isBlocked) {
    if (isBlocked) return "fill-danger";
    if (ratioPct >= 100) return "fill-success";
    if (ratioPct < 35) return "fill-warning";
    return "";
  }

  function renderAssigneesCell(assigneeIds, memberMap) {
    const members = assigneeIds.map((id) => memberMap.get(id)).filter(Boolean);
    if (!members.length) return `<span style="color:var(--text-muted)">Unassigned</span>`;
    if (members.length === 1) {
      const m = members[0];
      return `<span class="member-pill"><span class="avatar" style="background:${esc(m.color || "#6366f1")}">${esc(initials(m.name))}</span>${esc(m.name)}</span>`;
    }
    return `
      <div class="member-pill" title="${esc(members.map((m) => m.name).join(", "))}">
        <span class="avatar-stack">
          ${members.slice(0, 3).map((m) => `<span class="avatar" style="background:${esc(m.color || "#6366f1")}">${esc(initials(m.name))}</span>`).join("")}
        </span>
        <span style="font-size:12.5px">${esc(members[0].name)} +${members.length - 1}</span>
      </div>
    `;
  }

  function renderLifecycleBar(stage) {
    const idx = Math.max(0, LIFECYCLE_STAGES.indexOf(stage));
    const isDeployed = stage === "Deployed";
    return `
      <div class="lifecycle-steps" title="Lifecycle: ${esc(stage)}">
        ${LIFECYCLE_STAGES.map((st, i) => {
          const cls = isDeployed ? "deployed" : (i < idx ? "passed" : (i === idx ? "current" : ""));
          return `<span class="lifecycle-seg ${cls}" title="${esc(st)}"></span>`;
        }).join("")}
      </div>
    `;
  }

  // ---- Master Render ----
  function renderAll() {
    syncGlobalDropdowns();
    syncSidebarBadges();

    if (ui.view === "overview") renderOverview();
    if (ui.view === "daily") renderDaily();
    if (ui.view === "tasks") renderTasks();
    if (ui.view === "issues") renderIssues();
    if (ui.view === "projects") renderProjects();
    if (ui.view === "team") renderTeam();
    if (ui.view === "workload") renderWorkload();
    if (ui.view === "checkins") renderCheckins();

    if (ui.drawerItem) renderDrawer();
  }

  function syncSidebarBadges() {
    const today = todayIso();
    const todayPending = state.tasks.filter((t) => getTaskDate(t) === today && !isTaskCompleted(t)).length;
    document.getElementById("nav-daily-count").textContent = todayPending;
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

    const today = todayIso();
    const todayTasks = tasks.filter((t) => getTaskDate(t) === today);
    const todayDone = todayTasks.filter(isTaskCompleted).length;

    const totalTasks = tasks.length;
    const doneTasks = tasks.filter(isTaskCompleted).length;
    const blockedTasks = tasks.filter((t) => t.status === "Blocked" || getTaskEod(t) === "Blocked").length;
    const overdueTasks = tasks.filter(isOverdue).length;
    const completionRatio = totalTasks ? Math.round((doneTasks / totalTasks) * 100) : 0;
    const openIssues = issues.filter((i) => i.status !== "Resolved");

    const hasTeam = state.members.length > 0;
    const hasProjects = state.projects.length > 0;
    const hasTasks = state.tasks.length > 0;
    const radius = 26;
    const circ = 2 * Math.PI * radius;
    const dashOffset = circ - (completionRatio / 100) * circ;

    document.getElementById("overview-hero").innerHTML = `
      <div class="hero-left">
        <div class="hero-eyebrow">lightbrigade's logs · ${new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}</div>
        <h1 class="hero-title">${hasTeam || hasProjects || hasTasks ? "Team, Modules & Daily EOD Pulse" : "Welcome to lightbrigade's logs"}</h1>
        <p class="hero-desc">${
          hasTasks
            ? `Today: ${todayDone} of ${todayTasks.length} daily task${todayTasks.length === 1 ? "" : "s"} completed · ${state.modules.length} module${state.modules.length === 1 ? "" : "s"} tracked across ${projects.length} project${projects.length === 1 ? "" : "s"}.`
            : "Your workspace is clean and ready. Add your team, set up projects with modules & lifecycles, or assign daily tasks anytime."
        }</p>
        <div class="hero-steps">
          <button type="button" class="step-chip ${hasTeam ? "done" : ""}" id="hero-step-team">
            <span>${hasTeam ? "✓" : "1."}</span>
            <span>${hasTeam ? `${state.members.length} Team Member${state.members.length === 1 ? "" : "s"}` : "Add Your Team"}</span>
          </button>
          <button type="button" class="step-chip ${hasProjects ? "done" : ""}" id="hero-step-proj">
            <span>${hasProjects ? "✓" : "2."}</span>
            <span>${hasProjects ? `${state.projects.length} Project${state.projects.length === 1 ? "" : "s"} · ${state.modules.length} Mod` : "Create Project & Modules"}</span>
          </button>
          <button type="button" class="step-chip ${hasTasks ? "done" : ""}" id="hero-step-daily">
            <span>${hasTasks ? "✓" : "3."}</span>
            <span>${hasTasks ? "Open Daily EOD Tracker" : "Assign Daily Task"}</span>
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
          <div style="font-size:21px;font-weight:800;letter-spacing:-0.02em">${doneTasks} / ${totalTasks}</div>
          <div style="font-size:12px;color:var(--text-muted)">Tasks Completed</div>
          <button type="button" class="btn btn-primary btn-sm" id="hero-export-btn" style="margin-top:6px">⬇ Extract .xlsx</button>
        </div>
      </div>
    `;

    document.getElementById("hero-step-team").addEventListener("click", () => openMemberModal());
    document.getElementById("hero-step-proj").addEventListener("click", () => openProjectModal());
    document.getElementById("hero-step-daily").addEventListener("click", () => switchView("daily"));
    document.getElementById("hero-export-btn").addEventListener("click", exportFullWorkbook);

    // KPI Cards
    document.getElementById("overview-kpis").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Today's Tasks</div>
        <div class="kpi-value">${todayTasks.length}</div>
        <div class="kpi-sub">${todayDone} completed EOD</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Project Modules</div>
        <div class="kpi-value">${state.modules.length}</div>
        <div class="kpi-sub">${state.modules.filter((m) => m.stage === "Deployed").length} deployed</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Completed</div>
        <div class="kpi-value" style="color:var(--success)">${doneTasks}</div>
        <div class="kpi-sub">Out of ${totalTasks} total tasks</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Blocked / Overdue</div>
        <div class="kpi-value" style="color:${(blockedTasks + overdueTasks) ? "var(--danger)" : "inherit"}">${blockedTasks + overdueTasks}</div>
        <div class="kpi-sub">${blockedTasks} blocked · ${overdueTasks} overdue</div>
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
      chartContainer.innerHTML = `<div class="empty-state" style="padding:24px 10px"><p>Assign tasks to see live status breakdown.</p></div>`;
    } else {
      chartContainer.innerHTML = `<div class="chart-bars">` +
        TASK_STATUSES.map((st) => {
          const count = tasks.filter((t) => t.status === st).length;
          const widthPct = Math.round((count / totalTasks) * 100);
          return `
            <div class="chart-bar-row">
              <span style="font-weight:600;color:var(--text-secondary)">${st}</span>
              <div class="chart-bar-track">
                <div class="chart-bar-fill" style="width:${widthPct}%;background:${chartColors[st]}"></div>
              </div>
              <span class="progress-pct">${count}</span>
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
      document.getElementById("ov-add-member")?.addEventListener("click", () => openMemberModal());
    } else {
      teamContainer.innerHTML = members.map((m) => {
        const mTasks = state.tasks.filter((t) => taskMatchesMember(t, m.id));
        const mDone = mTasks.filter(isTaskCompleted).length;
        const mBlocked = mTasks.filter((t) => t.status === "Blocked" || getTaskEod(t) === "Blocked").length;
        const ratio = mTasks.length ? Math.round((mDone / mTasks.length) * 100) : 0;
        return `
          <div class="stack-row" data-open-member="${esc(m.id)}">
            <div class="stack-row-top">
              <div class="member-pill">
                <span class="avatar" style="background:${esc(m.color || "#6366f1")}">${esc(initials(m.name))}</span>
                <div>
                  <div class="stack-row-title">${esc(m.name)}</div>
                  <div style="font-size:11.5px;color:var(--text-muted)">${esc(m.role || "Team Member")}</div>
                </div>
              </div>
              <span class="badge ${mDone === mTasks.length && mTasks.length ? "badge-success" : "badge-neutral"}">${mDone}/${mTasks.length} done</span>
            </div>
            <div class="progress-bar-track">
              <div class="progress-bar-fill ${progressBarClass(ratio, mBlocked > 0)}" style="width:${ratio}%"></div>
            </div>
            <div class="stack-row-meta">
              <span>${mTasks.length} assigned</span>
              <span>·</span>
              <span>${mTasks.length - mDone} open</span>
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
      document.getElementById("ov-add-proj")?.addEventListener("click", () => openProjectModal());
    } else {
      projContainer.innerHTML = projects.map((p) => {
        const pTasks = state.tasks.filter((t) => t.projectId === p.id);
        const pMods = state.modules.filter((m) => m.projectId === p.id);
        const pDone = pTasks.filter(isTaskCompleted).length;
        const pOpenIssues = state.issues.filter((i) => i.projectId === p.id && i.status !== "Resolved").length;
        const ratio = pTasks.length ? Math.round((pDone / pTasks.length) * 100) : 0;
        return `
          <div class="stack-row" data-open-project="${esc(p.id)}">
            <div class="stack-row-top">
              <div class="project-chip">
                <span class="color-dot" style="background:${esc(p.color || "#6366f1")}"></span>
                <span class="stack-row-title">${esc(p.name)}</span>
              </div>
              <span class="badge ${statusBadgeClass(p.status)}">${esc(p.status)}</span>
            </div>
            <div class="progress-bar-track">
              <div class="progress-bar-fill ${progressBarClass(ratio, p.status === "At Risk")}" style="width:${ratio}%"></div>
            </div>
            <div class="stack-row-meta">
              <span><strong>${pMods.length}</strong> modules</span>
              <span>·</span>
              <span><strong>${pDone}/${pTasks.length}</strong> tasks done</span>
              <span>·</span>
              <span>${pOpenIssues} open issues</span>
            </div>
          </div>
        `;
      }).join("");
    }

    // Alerts list
    const alertsContainer = document.getElementById("overview-alerts-list");
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const moduleMap = new Map(state.modules.map((m) => [m.id, m]));
    const items = [
      ...openIssues.slice(0, 3).map((iss) => ({ kind: "issue", item: iss })),
      ...tasks.filter((t) => !isTaskCompleted(t)).sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority)).slice(0, 3).map((t) => ({ kind: "task", item: t }))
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
        const mod = item.moduleId ? moduleMap.get(item.moduleId) : null;
        const eod = getTaskEod(item);
        return `
          <div class="stack-row" data-open-drawer="task" data-id="${esc(item.id)}">
            <div class="stack-row-top">
              <span class="stack-row-title"><span class="mono-id">${esc(item.code)}</span> ${esc(item.title)}</span>
              <span class="badge ${statusBadgeClass(eod)}">EOD: ${esc(eod)}</span>
            </div>
            <div class="stack-row-meta">
              <span class="badge ${statusBadgeClass(item.priority)}">${esc(item.priority)}</span>
              <span>${esc(proj ? proj.name : "Separate Task")}${mod ? ` › ${esc(mod.name)} (${esc(mod.stage)})` : ""}</span>
              <span>· ${esc(getTaskDate(item))}</span>
            </div>
          </div>
        `;
      }).join("");
    }
  }

  // ---- Daily Tasks & EOD View ----
  function syncQuickModuleDropdown(moduleChanged = false) {
    const dqProj = document.getElementById("dq-project");
    const dqMod = document.getElementById("dq-module");
    const dqMem = document.getElementById("dq-member");
    if (!dqProj || !dqMod || !dqMem) return;

    const projId = dqProj.value;
    const projModules = projId ? state.modules.filter((m) => m.projectId === projId) : [];
    const prevMod = dqMod.value;

    if (!projId || !projModules.length) {
      dqMod.hidden = true;
      dqMod.innerHTML = `<option value="">No Module</option>`;
      dqMod.value = "";
    } else {
      dqMod.hidden = false;
      dqMod.innerHTML = `<option value="">General (No Module)</option>` +
        projModules.map((m) => `<option value="${esc(m.id)}">${esc(m.name)} (${esc(m.stage)})</option>`).join("");
      dqMod.value = projModules.some((m) => m.id === prevMod) ? prevMod : "";
    }

    // Update member dropdown to allow assigning all module members in one click
    const selectedMod = dqMod.value ? state.modules.find((m) => m.id === dqMod.value) : null;
    const prevMem = dqMem.value;
    let memOpts = "";
    if (selectedMod && selectedMod.assigneeIds.length > 1) {
      memOpts += `<option value="__MOD_ALL__">Module Team (${selectedMod.assigneeIds.length} members)</option>`;
    }
    memOpts += `<option value="">Unassigned</option>` +
      state.members.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("");
    dqMem.innerHTML = memOpts;

    if (selectedMod && selectedMod.assigneeIds.length > 1 && (moduleChanged || !prevMem || prevMem === "__MOD_ALL__")) {
      dqMem.value = "__MOD_ALL__";
    } else if (selectedMod && selectedMod.assigneeIds.length === 1 && (moduleChanged || !prevMem)) {
      dqMem.value = selectedMod.assigneeIds[0];
    } else if (prevMem && Array.from(dqMem.options).some((o) => o.value === prevMem)) {
      dqMem.value = prevMem;
    } else if (ui.memberId !== "all") {
      dqMem.value = ui.memberId;
    } else if (state.members[0]) {
      dqMem.value = state.members[0].id;
    }
  }

  function renderDaily() {
    const picker = document.getElementById("daily-date-picker");
    picker.value = ui.dailyDate;

    const dqProj = document.getElementById("dq-project");
    const prevProj = dqProj.value;
    dqProj.innerHTML = `<option value="">Separate Task (No Project)</option>` +
      state.projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
    if (prevProj && state.projects.some((p) => p.id === prevProj)) dqProj.value = prevProj;
    else if (ui.projectId !== "all") dqProj.value = ui.projectId;

    syncQuickModuleDropdown();

    const dayTasks = getDailyTasks(ui.dailyDate);
    const doneCount = dayTasks.filter(isTaskCompleted).length;
    const pendingCount = dayTasks.filter((t) => getTaskEod(t) === "Pending").length;
    const carryCount = dayTasks.filter((t) => getTaskEod(t) === "Carry Over").length;
    const blockedCount = dayTasks.filter((t) => getTaskEod(t) === "Blocked" || t.status === "Blocked").length;

    document.getElementById("daily-kpis").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Tasks (${ui.dailyDate === todayIso() ? "Today" : ui.dailyDate})</div>
        <div class="kpi-value">${dayTasks.length}</div>
        <div class="kpi-sub">Daily, module &amp; separate tasks</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Completed at EOD</div>
        <div class="kpi-value" style="color:var(--success)">${doneCount}</div>
        <div class="kpi-sub">${dayTasks.length ? `${doneCount}/${dayTasks.length} finished` : "No tasks yet"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Pending EOD</div>
        <div class="kpi-value">${pendingCount}</div>
        <div class="kpi-sub">Awaiting EOD check</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Carry Over</div>
        <div class="kpi-value" style="color:${carryCount ? "var(--warning)" : "inherit"}">${carryCount}</div>
        <div class="kpi-sub">Moved to next day</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Blocked</div>
        <div class="kpi-value" style="color:${blockedCount ? "var(--danger)" : "inherit"}">${blockedCount}</div>
        <div class="kpi-sub">Needs attention</div>
      </div>
    `;

    const groupsEl = document.getElementById("daily-groups");
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const moduleMap = new Map(state.modules.map((m) => [m.id, m]));
    const memberMap = new Map(state.members.map((m) => [m.id, m]));

    if (!dayTasks.length && !state.members.length) {
      groupsEl.innerHTML = `
        <div class="panel empty-state">
          <p>No team members or tasks for ${esc(ui.dailyDate)} yet. Add your team in Team Roster or use the quick-assign bar above!</p>
          <button type="button" class="btn btn-primary btn-sm" id="daily-empty-member">+ Add Team Member</button>
        </div>`;
      document.getElementById("daily-empty-member")?.addEventListener("click", () => openMemberModal());
      return;
    }

    if (!dayTasks.length) {
      groupsEl.innerHTML = `
        <div class="panel empty-state">
          <p>No tasks scheduled for <strong>${esc(ui.dailyDate)}</strong> yet. Use the bar above to assign a daily, module, or separate task right away.</p>
        </div>`;
      return;
    }

    const sections = [];
    const unassigned = dayTasks.filter((t) => getTaskAssignees(t).length === 0);

    state.members.forEach((m) => {
      if (ui.memberId !== "all" && m.id !== ui.memberId) return;
      const mTasks = dayTasks.filter((t) => taskMatchesMember(t, m.id));
      if (!mTasks.length) return;
      const mDone = mTasks.filter(isTaskCompleted).length;
      sections.push(`
        <div class="panel">
          <div class="panel-header">
            <div class="member-pill">
              <span class="avatar" style="background:${esc(m.color || "#6366f1")}">${esc(initials(m.name))}</span>
              <div>
                <h2 style="font-size:15px">${esc(m.name)}</h2>
                <div style="font-size:11.5px;color:var(--text-muted)">${esc(m.role || "Team Member")}</div>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              <span class="badge ${mDone === mTasks.length ? "badge-success" : "badge-neutral"}">${mDone}/${mTasks.length} Completed EOD</span>
              <button type="button" class="btn btn-ghost btn-sm" data-assign-to-member="${esc(m.id)}">+ Task</button>
            </div>
          </div>
          <div class="stack-list">
            ${mTasks.map((t) => renderDailyTaskRow(t, projectMap, moduleMap, memberMap, m.id)).join("")}
          </div>
        </div>
      `);
    });

    if (unassigned.length) {
      const uDone = unassigned.filter(isTaskCompleted).length;
      sections.push(`
        <div class="panel">
          <div class="panel-header">
            <h2>Unassigned Tasks</h2>
            <span class="badge badge-neutral">${uDone}/${unassigned.length} Completed EOD</span>
          </div>
          <div class="stack-list">
            ${unassigned.map((t) => renderDailyTaskRow(t, projectMap, moduleMap, memberMap, null)).join("")}
          </div>
        </div>
      `);
    }

    groupsEl.innerHTML = sections.join("");
  }

  function renderDailyTaskRow(t, projectMap, moduleMap, memberMap, currentMemberId) {
    const proj = t.projectId ? projectMap.get(t.projectId) : null;
    const mod = t.moduleId ? moduleMap.get(t.moduleId) : null;
    const assignees = getTaskAssignees(t).map((id) => memberMap.get(id)).filter(Boolean);
    const sharedWith = assignees.filter((m) => m.id !== currentMemberId).map((m) => m.name);
    const eod = getTaskEod(t);
    const done = isTaskCompleted(t);

    return `
      <div class="daily-task-row ${done ? "is-completed" : ""}">
        <div class="daily-task-main">
          <button type="button" class="eod-toggle-btn ${done ? "checked" : ""}" data-toggle-eod="${esc(t.id)}" title="${done ? "Completed at EOD — click to reopen" : "Mark completed at EOD"}">✓</button>
          <div style="min-width:0;cursor:pointer" data-open-drawer="task" data-id="${esc(t.id)}">
            <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
              <span class="mono-id">${esc(t.code)}</span>
              <span style="font-weight:600;${done ? "text-decoration:line-through;opacity:0.75" : ""}">${esc(t.title)}</span>
              ${proj
                ? `<span class="project-chip" style="font-size:11.5px"><span class="color-dot" style="background:${esc(proj.color || "#6366f1")}"></span>${esc(proj.name)}</span>`
                : `<span class="tag-chip">Separate Task</span>`}
              ${mod ? `<span class="badge ${statusBadgeClass(mod.stage)}" style="font-size:10.5px">${esc(mod.name)} · ${esc(mod.stage)}</span>` : ""}
              ${sharedWith.length ? `<span class="tag-chip" title="Shared task">Shared w/ ${esc(sharedWith.join(", "))}</span>` : ""}
              ${t.carriedFromId ? `<span class="tag-chip">Carried Over</span>` : ""}
              ${t.completedViaCarryOverDate ? `<span class="badge badge-success" style="font-size:10.5px">Completed ${esc(t.completedViaCarryOverDate)}</span>` : ""}
              <span class="badge ${statusBadgeClass(t.priority)}">${esc(t.priority)}</span>
            </div>
          </div>
        </div>
        <div class="daily-task-controls">
          <select class="inline-select ${selectEodClass(eod)}" data-inline-eod="${esc(t.id)}" aria-label="EOD outcome">
            ${EOD_STATUSES.map((s) => `<option value="${s}" ${eod === s ? "selected" : ""}>EOD: ${s}</option>`).join("")}
          </select>
          <input type="text" class="eod-note-input" autocomplete="off" value="${esc(t.eodNote || "")}" placeholder="EOD note..." data-inline-eod-note="${esc(t.id)}" aria-label="EOD note" />
          <button type="button" class="btn btn-ghost btn-sm" data-open-drawer="task" data-id="${esc(t.id)}">Details</button>
          <button type="button" class="btn btn-danger btn-sm" data-delete-task="${esc(t.id)}" title="Remove task">Remove</button>
        </div>
      </div>
    `;
  }

  // ---- All Tasks View ----
  function renderTasks() {
    const tasks = getFilteredTasks();
    const tablePanel = document.getElementById("tasks-table-panel");
    const boardEl = document.getElementById("tasks-board");
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const moduleMap = new Map(state.modules.map((m) => [m.id, m]));
    const memberMap = new Map(state.members.map((m) => [m.id, m]));

    document.querySelectorAll("[data-task-mode]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.taskMode === ui.taskMode);
    });

    if (ui.taskMode === "board") {
      tablePanel.hidden = true;
      boardEl.hidden = false;
      renderTasksBoard(tasks, projectMap, moduleMap, memberMap);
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
      const mod = t.moduleId ? moduleMap.get(t.moduleId) : null;
      const openIssues = state.issues.filter((i) => i.taskId === t.id && i.status !== "Resolved").length;
      const overdue = isOverdue(t);
      const eod = getTaskEod(t);
      const done = isTaskCompleted(t);
      const latestNote = t.eodNote ? `EOD: ${t.eodNote}` : ((t.logs && t.logs.length > 0) ? `[${t.logs[0].date}] ${t.logs[0].text}` : (t.notes || ""));

      return `
        <tr data-task-id="${esc(t.id)}">
          <td><span class="mono-id">${esc(t.code)}</span></td>
          <td class="task-title-cell" data-open-drawer="task" data-id="${esc(t.id)}">
            <div class="task-title-main" style="${done ? "text-decoration:line-through;opacity:0.75" : ""}">${esc(t.title)}</div>
            ${latestNote ? `<div class="task-note-preview">${esc(latestNote)}</div>` : ""}
          </td>
          <td>
            ${proj
              ? `<div class="project-chip"><span class="color-dot" style="background:${esc(proj.color || "#6366f1")}"></span>${esc(proj.name)}</div>`
              : `<span class="tag-chip">Separate Task</span>`}
            ${mod ? `<div style="margin-top:4px"><span class="badge ${statusBadgeClass(mod.stage)}" style="font-size:10.5px">${esc(mod.name)} · ${esc(mod.stage)}</span></div>` : ""}
          </td>
          <td>${renderAssigneesCell(getTaskAssignees(t), memberMap)}</td>
          <td><span class="badge ${statusBadgeClass(t.priority)}">${esc(t.priority)}</span></td>
          <td>
            <select class="inline-select ${selectStatusClass(t.status)}" data-inline-task-status="${esc(t.id)}" aria-label="Task status">
              ${TASK_STATUSES.map((s) => `<option value="${s}" ${t.status === s ? "selected" : ""}>${s}</option>`).join("")}
            </select>
          </td>
          <td>
            <div style="display:flex;align-items:center;gap:6px">
              <button type="button" class="eod-toggle-btn ${done ? "checked" : ""}" style="width:22px;height:22px;font-size:12px" data-toggle-eod="${esc(t.id)}" title="Toggle EOD Completed">✓</button>
              <select class="inline-select ${selectEodClass(eod)}" data-inline-eod="${esc(t.id)}" aria-label="EOD outcome">
                ${EOD_STATUSES.map((s) => `<option value="${s}" ${eod === s ? "selected" : ""}>${s}</option>`).join("")}
              </select>
            </div>
          </td>
          <td>
            <div>${esc(getTaskDate(t))}</div>
            ${overdue ? `<div style="font-size:10.5px" class="overdue-text">Due ${esc(t.dueDate)}</div>` : ""}
          </td>
          <td>
            ${openIssues
              ? `<button type="button" class="badge badge-danger" style="border:0;cursor:pointer" data-open-drawer="task" data-id="${esc(t.id)}">${openIssues} open</button>`
              : `<span style="color:var(--text-muted)">0</span>`}
          </td>
          <td style="text-align:right;white-space:nowrap;">
            <button type="button" class="btn btn-ghost btn-sm" data-open-drawer="task" data-id="${esc(t.id)}">Notes</button>
            <button type="button" class="btn btn-ghost btn-sm" data-edit-task="${esc(t.id)}">Edit</button>
            <button type="button" class="btn btn-danger btn-sm" data-delete-task="${esc(t.id)}" title="Remove task">Remove</button>
          </td>
        </tr>
      `;
    }).join("");
  }

  function renderTasksBoard(tasks, projectMap, moduleMap, memberMap) {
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
            const mod = t.moduleId ? moduleMap.get(t.moduleId) : null;
            const assignees = getTaskAssignees(t).map((id) => memberMap.get(id)?.name).filter(Boolean);
            const eod = getTaskEod(t);
            return `
              <div class="kanban-card" draggable="true" data-drag-task="${esc(t.id)}" data-open-drawer="task" data-id="${esc(t.id)}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                  <span class="mono-id">${esc(t.code)}</span>
                  <div style="display:flex;align-items:center;gap:4px">
                    <span class="badge ${statusBadgeClass(t.priority)}">${esc(t.priority)}</span>
                    <button type="button" class="btn btn-ghost btn-sm" style="padding:1px 6px;color:var(--danger)" data-delete-task="${esc(t.id)}" title="Remove task">✕</button>
                  </div>
                </div>
                <div style="font-weight:600;font-size:13.5px">${esc(t.title)}</div>
                ${mod ? `<div><span class="badge ${statusBadgeClass(mod.stage)}" style="font-size:10.5px">${esc(mod.name)} · ${esc(mod.stage)}</span></div>` : ""}
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:var(--text-muted);gap:6px">
                  <span>${esc(assignees.length ? assignees.join(", ") : "Unassigned")}</span>
                  <span class="badge ${statusBadgeClass(eod)}" style="font-size:10.5px">EOD: ${esc(eod)}</span>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:var(--text-muted)">
                  ${proj
                    ? `<span class="project-chip"><span class="color-dot" style="background:${esc(proj.color || "#6366f1")}"></span>${esc(proj.name)}</span>`
                    : `<span class="tag-chip">Separate Task</span>`}
                  <span>${esc(getTaskDate(t))}</span>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      `;
    }).join("");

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
        if (task.status === "Done") task.eodStatus = "Completed";
        else if (task.status === "Blocked") task.eodStatus = "Blocked";
        else if (task.eodStatus === "Completed") task.eodStatus = "Pending";
        task.updatedAt = nowStamp();
        syncCarryOverChain(task);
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

  // ---- Projects List & Project Detail View ----
  function renderProjects() {
    const listWrap = document.getElementById("projects-list-wrap");
    const detailWrap = document.getElementById("project-detail-view");
    const grid = document.getElementById("projects-grid");
    const memberMap = new Map(state.members.map((m) => [m.id, m]));

    if (ui.selectedProjectId) {
      const proj = state.projects.find((p) => p.id === ui.selectedProjectId);
      if (proj) {
        listWrap.hidden = true;
        detailWrap.hidden = false;
        renderProjectDetail(proj, memberMap);
        return;
      }
      ui.selectedProjectId = null;
    }

    listWrap.hidden = false;
    detailWrap.hidden = true;

    if (!state.projects.length) {
      grid.innerHTML = `
        <div class="panel empty-state">
          <p>No projects created yet. Create a project, then click it to manage its modules and development lifecycles.</p>
          <button type="button" class="btn btn-primary btn-sm" id="projects-empty-add">+ New Project</button>
        </div>
      `;
      document.getElementById("projects-empty-add")?.addEventListener("click", () => openProjectModal());
      return;
    }

    grid.innerHTML = state.projects.map((p) => {
      const pTasks = state.tasks.filter((t) => t.projectId === p.id);
      const pDone = pTasks.filter(isTaskCompleted).length;
      const pRatio = pTasks.length ? Math.round((pDone / pTasks.length) * 100) : 0;
      const pIssues = state.issues.filter((i) => i.projectId === p.id && i.status !== "Resolved").length;
      const pMods = state.modules.filter((m) => m.projectId === p.id);
      const lead = memberMap.get(p.leadId);

      return `
        <article class="project-list-card" data-open-project="${esc(p.id)}">
          <div class="project-list-top">
            <div>
              <div class="project-chip" style="font-size:16px;font-weight:700">
                <span class="color-dot" style="width:11px;height:11px;background:${esc(p.color || "#6366f1")}"></span>
                <span>${esc(p.name)}</span>
                <span class="badge ${statusBadgeClass(p.status)}">${esc(p.status)}</span>
              </div>
              ${p.description ? `<p class="entity-card-desc" style="margin-top:4px">${esc(p.description)}</p>` : ""}
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <button type="button" class="btn btn-primary btn-sm" data-open-project="${esc(p.id)}">Open Modules (${pMods.length}) →</button>
              <button type="button" class="btn btn-secondary btn-sm" data-filter-project="${esc(p.id)}">View Tasks</button>
              <button type="button" class="btn btn-ghost btn-sm" data-edit-project="${esc(p.id)}">Edit</button>
            </div>
          </div>

          <div class="progress-bar-track">
            <div class="progress-bar-fill ${progressBarClass(pRatio, p.status === "At Risk")}" style="width:${pRatio}%"></div>
          </div>

          <div class="project-list-metrics">
            <span><strong>${pMods.length}</strong> module${pMods.length === 1 ? "" : "s"}</span>
            <span>·</span>
            <span><strong>${pDone} / ${pTasks.length}</strong> tasks done</span>
            <span>·</span>
            <span style="color:${pIssues ? "var(--danger)" : "inherit"}"><strong>${pIssues}</strong> open issue${pIssues === 1 ? "" : "s"}</span>
            <span>·</span>
            <span>Lead: <strong>${esc(lead ? lead.name : "Unassigned")}</strong></span>
            ${p.targetDate ? `<span>· Target: <strong>${esc(p.targetDate)}</strong></span>` : ""}
          </div>
        </article>
      `;
    }).join("");
  }

  function renderProjectDetail(proj, memberMap) {
    const detailWrap = document.getElementById("project-detail-view");
    const pMods = state.modules.filter((m) => m.projectId === proj.id);
    const pTasks = state.tasks.filter((t) => t.projectId === proj.id);
    const pDone = pTasks.filter(isTaskCompleted).length;
    const pDeployed = pMods.filter((m) => m.stage === "Deployed").length;
    const pIssues = state.issues.filter((i) => i.projectId === proj.id && i.status !== "Resolved").length;
    const lead = memberMap.get(proj.leadId);

    detailWrap.innerHTML = `
      <div class="project-detail-wrap">
        <div class="view-header">
          <div>
            <button type="button" class="btn btn-ghost btn-sm" id="proj-back-btn" style="margin-bottom:6px;padding-left:0">← Back to Projects</button>
            <div class="project-chip" style="font-size:22px;font-weight:800">
              <span class="color-dot" style="width:13px;height:13px;background:${esc(proj.color || "#6366f1")}"></span>
              <span>${esc(proj.name)}</span>
              <span class="badge ${statusBadgeClass(proj.status)}">${esc(proj.status)}</span>
            </div>
            <p class="subtitle">${esc(proj.description || "Manage modules, development lifecycles, assigned people, and daily tasks for this project.")} · Lead: ${esc(lead ? lead.name : "Unassigned")}${proj.targetDate ? ` · Target: ${esc(proj.targetDate)}` : ""}</p>
          </div>
          <div class="view-header-actions">
            <button type="button" class="btn btn-secondary" data-edit-project="${esc(proj.id)}">Edit Project</button>
            <button type="button" class="btn btn-secondary" id="proj-detail-add-task">+ Assign Task</button>
            <button type="button" class="btn btn-primary" data-add-module="${esc(proj.id)}">+ Add Module</button>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">Modules</div>
            <div class="kpi-value">${pMods.length}</div>
            <div class="kpi-sub">${pDeployed} deployed</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Project Tasks</div>
            <div class="kpi-value">${pTasks.length}</div>
            <div class="kpi-sub">${pDone} completed</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Open Tasks</div>
            <div class="kpi-value">${pTasks.length - pDone}</div>
            <div class="kpi-sub">Pending completion</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Open Issues</div>
            <div class="kpi-value" style="color:${pIssues ? "var(--danger)" : "inherit"}">${pIssues}</div>
            <div class="kpi-sub">Linked to project</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Target Date</div>
            <div class="kpi-value" style="font-size:18px;margin-top:10px">${esc(proj.targetDate || "—")}</div>
            <div class="kpi-sub">Lead: ${esc(lead ? lead.name : "Unassigned")}</div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <h2>Modules &amp; Development Lifecycles (${pMods.length})</h2>
            <button type="button" class="btn btn-primary btn-sm" data-add-module="${esc(proj.id)}">+ Add Module</button>
          </div>
          ${pMods.length ? `
            <div class="stack-list">
              ${pMods.map((mod) => {
                const mTasks = pTasks.filter((t) => t.moduleId === mod.id);
                const mDone = mTasks.filter(isTaskCompleted).length;
                const assignees = (mod.assigneeIds || []).map((id) => memberMap.get(id)).filter(Boolean);
                return `
                  <div class="module-detail-card">
                    <div class="module-detail-top">
                      <div>
                        <div style="font-size:15.5px;font-weight:700">
                          <span class="mono-id">${esc(mod.code)}</span> ${esc(mod.name)}
                        </div>
                        ${mod.notes ? `<div style="font-size:12.5px;color:var(--text-muted);margin-top:2px">${esc(mod.notes)}</div>` : ""}
                      </div>
                      <div class="module-detail-actions">
                        <select class="inline-select" data-inline-module-stage="${esc(mod.id)}" aria-label="Module lifecycle stage">
                          ${LIFECYCLE_STAGES.map((st) => `<option value="${st}" ${mod.stage === st ? "selected" : ""}>${st}</option>`).join("")}
                        </select>
                        <button type="button" class="btn btn-primary btn-sm" data-quick-module-task="${esc(mod.id)}" title="Add this module itself as a Daily Task for Today">⚡ Add to Today's Tasks</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-add-module-task="${esc(mod.id)}" title="Open task form pre-filled with this module">+ Custom Task</button>
                        <button type="button" class="btn btn-ghost btn-sm" data-edit-module="${esc(mod.id)}">Edit</button>
                      </div>
                    </div>
                    ${renderLifecycleBar(mod.stage)}
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:12.5px">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                        <span style="color:var(--text-muted)">Team:</span>
                        ${assignees.length
                          ? assignees.map((m) => `<span class="tag-chip"><span class="color-dot" style="display:inline-block;margin-right:5px;background:${esc(m.color || "#6366f1")}"></span>${esc(m.name)}</span>`).join("")
                          : `<span style="color:var(--text-muted)">Unassigned</span>`}
                      </div>
                      <div style="display:flex;align-items:center;gap:10px;color:var(--text-muted)">
                        <span><strong>${mDone}/${mTasks.length}</strong> tasks done</span>
                        ${mod.targetDate ? `<span>Target: ${esc(mod.targetDate)}</span>` : ""}
                      </div>
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
          ` : `
            <div class="empty-state" style="padding:26px 12px">
              <p>No modules added to this project yet. Add modules to track development lifecycles and multi-person ownership.</p>
              <button type="button" class="btn btn-primary btn-sm" data-add-module="${esc(proj.id)}">+ Add First Module</button>
            </div>
          `}
        </div>

        <div class="panel">
          <div class="panel-header">
            <h2>Project Tasks (${pTasks.length})</h2>
            <button type="button" class="btn btn-ghost btn-sm" data-filter-project="${esc(proj.id)}">Open in All Tasks →</button>
          </div>
          ${pTasks.length ? `
            <div class="stack-list">
              ${pTasks.map((t) => {
                const mod = t.moduleId ? state.modules.find((m) => m.id === t.moduleId) : null;
                const eod = getTaskEod(t);
                const done = isTaskCompleted(t);
                return `
                  <div class="daily-task-row ${done ? "is-completed" : ""}">
                    <div class="daily-task-main">
                      <button type="button" class="eod-toggle-btn ${done ? "checked" : ""}" data-toggle-eod="${esc(t.id)}" title="Toggle EOD Completed">✓</button>
                      <div style="cursor:pointer" data-open-drawer="task" data-id="${esc(t.id)}">
                        <span class="mono-id">${esc(t.code)}</span>
                        <span style="font-weight:600;margin-left:6px;${done ? "text-decoration:line-through;opacity:0.75" : ""}">${esc(t.title)}</span>
                        ${mod ? `<span class="badge ${statusBadgeClass(mod.stage)}" style="margin-left:6px;font-size:10.5px">${esc(mod.name)} · ${esc(mod.stage)}</span>` : ""}
                      </div>
                    </div>
                    <div class="daily-task-controls">
                      ${renderAssigneesCell(getTaskAssignees(t), memberMap)}
                      <span class="badge ${statusBadgeClass(eod)}">EOD: ${esc(eod)}</span>
                      <button type="button" class="btn btn-danger btn-sm" data-delete-task="${esc(t.id)}">Remove</button>
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
          ` : `<div style="font-size:13px;color:var(--text-muted)">No tasks linked to this project yet.</div>`}
        </div>
      </div>
    `;

    document.getElementById("proj-back-btn").addEventListener("click", () => {
      ui.selectedProjectId = null;
      renderProjects();
    });
    document.getElementById("proj-detail-add-task").addEventListener("click", () => {
      openTaskModal(null, { projectId: proj.id });
    });
  }

  // ---- Team Roster & Member Profile Detail View ----
  function renderTeam() {
    const listWrap = document.getElementById("team-list-wrap");
    const detailWrap = document.getElementById("member-detail-view");
    const grid = document.getElementById("team-grid");

    if (ui.selectedMemberId) {
      const mem = state.members.find((m) => m.id === ui.selectedMemberId);
      if (mem) {
        listWrap.hidden = true;
        detailWrap.hidden = false;
        renderMemberDetail(mem);
        return;
      }
      ui.selectedMemberId = null;
    }

    listWrap.hidden = false;
    detailWrap.hidden = true;

    if (!state.members.length) {
      grid.innerHTML = `
        <div class="panel empty-state" style="grid-column:1/-1">
          <p>Your team roster is empty. Add your team members so you can assign daily, module, or separate tasks and click their profiles for full details.</p>
          <button type="button" class="btn btn-primary btn-sm" id="team-empty-add">+ Add First Team Member</button>
        </div>
      `;
      document.getElementById("team-empty-add")?.addEventListener("click", () => openMemberModal());
      return;
    }

    grid.innerHTML = state.members.map((m) => {
      const mTasks = state.tasks.filter((t) => taskMatchesMember(t, m.id));
      const mDone = mTasks.filter(isTaskCompleted).length;
      const mBlocked = mTasks.filter((t) => t.status === "Blocked" || getTaskEod(t) === "Blocked").length;
      const mRatio = mTasks.length ? Math.round((mDone / mTasks.length) * 100) : 0;
      const mMods = state.modules.filter((mod) => (mod.assigneeIds || []).includes(m.id)).length;
      const skills = String(m.skills || "").split(",").map((s) => s.trim()).filter(Boolean);

      return `
        <article class="entity-card member-card-clickable" data-open-member="${esc(m.id)}">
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
              <span style="color:var(--text-secondary)">Tasks Completed</span>
              <strong>${mDone} / ${mTasks.length}</strong>
            </div>
            <div class="progress-bar-track">
              <div class="progress-bar-fill ${progressBarClass(mRatio, mBlocked > 0)}" style="width:${mRatio}%"></div>
            </div>
          </div>
          <div class="entity-stats">
            <div>
              <div class="entity-stat-label">Tasks</div>
              <div class="entity-stat-val">${mTasks.length}</div>
            </div>
            <div>
              <div class="entity-stat-label">Modules</div>
              <div class="entity-stat-val">${mMods}</div>
            </div>
            <div>
              <div class="entity-stat-label">Blocked</div>
              <div class="entity-stat-val" style="color:${mBlocked ? "var(--danger)" : "inherit"}">${mBlocked}</div>
            </div>
          </div>
          <div class="entity-card-footer">
            <span style="font-size:12px;color:var(--text-muted)">${esc(m.contact || `Cap: ${Number(m.capacity) || 5} tasks`)}</span>
            <div style="display:flex;gap:6px">
              <button type="button" class="btn btn-primary btn-sm" data-open-member="${esc(m.id)}">Profile →</button>
              <button type="button" class="btn btn-secondary btn-sm" data-assign-to-member="${esc(m.id)}">+ Task</button>
              <button type="button" class="btn btn-ghost btn-sm" data-edit-member="${esc(m.id)}">Edit</button>
            </div>
          </div>
        </article>
      `;
    }).join("");
  }

  function renderMemberDetail(m) {
    const detailWrap = document.getElementById("member-detail-view");
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const moduleMap = new Map(state.modules.map((mod) => [mod.id, mod]));

    const mTasks = state.tasks
      .filter((t) => taskMatchesMember(t, m.id))
      .sort((a, b) => getTaskDate(b).localeCompare(getTaskDate(a)));
    const mDone = mTasks.filter(isTaskCompleted).length;
    const mOpen = mTasks.length - mDone;
    const today = todayIso();
    const mToday = mTasks.filter((t) => getTaskDate(t) === today);
    const mTodayDone = mToday.filter(isTaskCompleted).length;
    const mMods = state.modules.filter((mod) => (mod.assigneeIds || []).includes(m.id));
    const mIssues = state.issues.filter((i) => i.ownerId === m.id);
    const mLogs = state.checkins.filter((c) => c.memberId === m.id);
    const skills = String(m.skills || "").split(",").map((s) => s.trim()).filter(Boolean);
    const customCards = Array.isArray(m.detailCards) ? m.detailCards : [];
    const cap = Number(m.capacity) || 5;

    detailWrap.innerHTML = `
      <div class="project-detail-wrap">
        <div class="view-header">
          <div>
            <button type="button" class="btn btn-ghost btn-sm" id="mem-back-btn" style="margin-bottom:6px;padding-left:0">← Back to Team Roster</button>
            <div class="member-pill" style="gap:12px">
              <span class="avatar avatar-lg" style="width:48px;height:48px;font-size:17px;background:${esc(m.color || "#6366f1")}">${esc(initials(m.name))}</span>
              <div>
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                  <h1 style="font-size:23px;font-weight:800">${esc(m.name)}</h1>
                  <span class="badge ${statusBadgeClass(m.availability || "Available")}">${esc(m.availability || "Available")}</span>
                </div>
                <p class="subtitle">${esc(m.role || "Team Member")}${m.contact ? ` · ${esc(m.contact)}` : ""} · Capacity: ${mOpen} / ${cap} open tasks</p>
              </div>
            </div>
          </div>
          <div class="view-header-actions">
            <button type="button" class="btn btn-secondary" data-edit-member="${esc(m.id)}">Edit Profile</button>
            <button type="button" class="btn btn-secondary" id="mem-add-card-btn">+ Add Detail Card</button>
            <button type="button" class="btn btn-secondary" id="mem-add-log-btn">+ 1:1 / Team Log</button>
            <button type="button" class="btn btn-primary" data-assign-to-member="${esc(m.id)}">+ Assign Task</button>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">Today's Tasks</div>
            <div class="kpi-value">${mToday.length}</div>
            <div class="kpi-sub">${mTodayDone} completed EOD</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Total Completed</div>
            <div class="kpi-value" style="color:var(--success)">${mDone} / ${mTasks.length}</div>
            <div class="kpi-sub">${mOpen} open remaining</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Modules Assigned</div>
            <div class="kpi-value">${mMods.length}</div>
            <div class="kpi-sub">${mMods.filter((mod) => mod.stage === "Deployed").length} deployed</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Issues Owned</div>
            <div class="kpi-value" style="color:${mIssues.filter((i) => i.status !== "Resolved").length ? "var(--warning)" : "inherit"}">${mIssues.filter((i) => i.status !== "Resolved").length}</div>
            <div class="kpi-sub">${mIssues.length} total issues</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">1:1 &amp; Logs</div>
            <div class="kpi-value">${mLogs.length}</div>
            <div class="kpi-sub">Recorded check-ins</div>
          </div>
        </div>

        <!-- Profile & Custom Detail Cards -->
        <div class="panel">
          <div class="panel-header">
            <h2>Profile &amp; Detail Cards</h2>
            <button type="button" class="btn btn-primary btn-sm" id="mem-add-card-btn-2">+ Add Detail Card</button>
          </div>
          <div class="detail-cards-grid">
            <div class="profile-detail-card">
              <div class="profile-detail-label">Role &amp; Availability</div>
              <div class="profile-detail-value">${esc(m.role || "Team Member")} · ${esc(m.availability || "Available")}</div>
            </div>
            <div class="profile-detail-card">
              <div class="profile-detail-label">Contact / Handle</div>
              <div class="profile-detail-value">${esc(m.contact || "Not set")}</div>
            </div>
            <div class="profile-detail-card">
              <div class="profile-detail-label">Workload Capacity</div>
              <div class="profile-detail-value">${mOpen} open / ${cap} max tasks</div>
            </div>
            <div class="profile-detail-card">
              <div class="profile-detail-label">Skills &amp; Focus</div>
              <div class="profile-detail-value">${skills.length ? esc(skills.join(", ")) : "Not specified"}</div>
            </div>
            ${m.notes ? `
              <div class="profile-detail-card" style="grid-column:span 2">
                <div class="profile-detail-label">Manager Notes</div>
                <div class="profile-detail-value" style="font-weight:500">${esc(m.notes)}</div>
              </div>
            ` : ""}
            ${customCards.map((card) => `
              <div class="profile-detail-card">
                <div class="profile-detail-card-top">
                  <span class="profile-detail-label">${esc(card.label)}</span>
                  <div style="display:flex;gap:4px">
                    <button type="button" class="btn btn-ghost btn-sm" style="padding:1px 6px;font-size:11px" data-edit-detail-card="${esc(card.id)}">Edit</button>
                    <button type="button" class="btn btn-ghost btn-sm" style="padding:1px 6px;font-size:11px;color:var(--danger)" data-delete-detail-card="${esc(card.id)}">✕</button>
                  </div>
                </div>
                <div class="profile-detail-value">${esc(card.value)}</div>
              </div>
            `).join("")}
          </div>
        </div>

        <!-- Assigned Modules -->
        <div class="panel">
          <div class="panel-header">
            <h2>Assigned Modules &amp; Lifecycles (${mMods.length})</h2>
          </div>
          ${mMods.length ? `
            <div class="stack-list">
              ${mMods.map((mod) => {
                const proj = projectMap.get(mod.projectId);
                return `
                  <div class="module-detail-card">
                    <div class="module-detail-top">
                      <div>
                        <div style="font-weight:700">
                          <span class="mono-id">${esc(mod.code)}</span> ${esc(mod.name)}
                          ${proj ? `<span class="tag-chip" style="margin-left:6px">${esc(proj.name)}</span>` : ""}
                        </div>
                      </div>
                      <div class="module-detail-actions">
                        <select class="inline-select" data-inline-module-stage="${esc(mod.id)}" aria-label="Module lifecycle stage">
                          ${LIFECYCLE_STAGES.map((st) => `<option value="${st}" ${mod.stage === st ? "selected" : ""}>${st}</option>`).join("")}
                        </select>
                        <button type="button" class="btn btn-primary btn-sm" data-quick-module-task="${esc(mod.id)}">⚡ Add to Today</button>
                      </div>
                    </div>
                    ${renderLifecycleBar(mod.stage)}
                  </div>
                `;
              }).join("")}
            </div>
          ` : `<div style="font-size:13px;color:var(--text-muted)">Not assigned to any project modules yet.</div>`}
        </div>

        <!-- All Assigned Tasks -->
        <div class="panel">
          <div class="panel-header">
            <h2>All Assigned Tasks &amp; EOD History (${mTasks.length})</h2>
            <button type="button" class="btn btn-primary btn-sm" data-assign-to-member="${esc(m.id)}">+ Assign Task</button>
          </div>
          ${mTasks.length ? `
            <div class="stack-list">
              ${mTasks.map((t) => {
                const proj = projectMap.get(t.projectId);
                const mod = t.moduleId ? moduleMap.get(t.moduleId) : null;
                const eod = getTaskEod(t);
                const done = isTaskCompleted(t);
                return `
                  <div class="daily-task-row ${done ? "is-completed" : ""}">
                    <div class="daily-task-main">
                      <button type="button" class="eod-toggle-btn ${done ? "checked" : ""}" data-toggle-eod="${esc(t.id)}" title="Toggle EOD Completed">✓</button>
                      <div style="cursor:pointer;min-width:0" data-open-drawer="task" data-id="${esc(t.id)}">
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                          <span class="mono-id">${esc(t.code)}</span>
                          <span style="font-weight:600;${done ? "text-decoration:line-through;opacity:0.75" : ""}">${esc(t.title)}</span>
                          <span class="tag-chip">${esc(getTaskDate(t))}</span>
                          ${proj ? `<span class="project-chip" style="font-size:11.5px"><span class="color-dot" style="background:${esc(proj.color || "#6366f1")}"></span>${esc(proj.name)}</span>` : `<span class="tag-chip">Separate Task</span>`}
                          ${mod ? `<span class="badge ${statusBadgeClass(mod.stage)}" style="font-size:10.5px">${esc(mod.name)} · ${esc(mod.stage)}</span>` : ""}
                          ${t.carriedFromId ? `<span class="tag-chip">Carried Over</span>` : ""}
                          ${t.completedViaCarryOverDate ? `<span class="badge badge-success" style="font-size:10.5px">Completed ${esc(t.completedViaCarryOverDate)}</span>` : ""}
                        </div>
                      </div>
                    </div>
                    <div class="daily-task-controls">
                      <select class="inline-select ${selectEodClass(eod)}" data-inline-eod="${esc(t.id)}" aria-label="EOD outcome">
                        ${EOD_STATUSES.map((s) => `<option value="${s}" ${eod === s ? "selected" : ""}>EOD: ${s}</option>`).join("")}
                      </select>
                      <button type="button" class="btn btn-ghost btn-sm" data-open-drawer="task" data-id="${esc(t.id)}">Details</button>
                      <button type="button" class="btn btn-danger btn-sm" data-delete-task="${esc(t.id)}">Remove</button>
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
          ` : `<div style="font-size:13px;color:var(--text-muted)">No tasks assigned to ${esc(m.name)} yet.</div>`}
        </div>

        <div class="two-col-grid">
          <div class="panel">
            <div class="panel-header">
              <h2>Issues Owned (${mIssues.length})</h2>
              <button type="button" class="btn btn-secondary btn-sm" id="mem-add-issue-btn">+ Log Issue</button>
            </div>
            ${mIssues.length ? `
              <div class="stack-list">
                ${mIssues.map((iss) => `
                  <div class="stack-row" data-open-drawer="issue" data-id="${esc(iss.id)}">
                    <div class="stack-row-top">
                      <span class="stack-row-title"><span class="mono-id">${esc(iss.code)}</span> ${esc(iss.title)}</span>
                      <span class="badge ${statusBadgeClass(iss.status)}">${esc(iss.status)}</span>
                    </div>
                    <div class="stack-row-meta">
                      <span class="badge ${statusBadgeClass(iss.severity)}">${esc(iss.severity)}</span>
                      <span>Reported ${esc(iss.reportedDate || "—")}</span>
                    </div>
                  </div>
                `).join("")}
              </div>
            ` : `<div style="font-size:13px;color:var(--text-muted)">No issues owned by ${esc(m.name)}.</div>`}
          </div>

          <div class="panel">
            <div class="panel-header">
              <h2>1:1 &amp; Team Logs (${mLogs.length})</h2>
              <button type="button" class="btn btn-secondary btn-sm" id="mem-add-log-btn-2">+ New Log</button>
            </div>
            ${mLogs.length ? `
              <div class="stack-list">
                ${mLogs.map((c) => `
                  <div class="log-entry">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                      <span class="badge ${statusBadgeClass(c.type)}">${esc(c.type)}</span>
                      <span class="log-entry-date">${esc(c.date)}</span>
                    </div>
                    <div class="log-entry-text">${esc(c.summary)}</div>
                    ${c.nextAction ? `<div style="font-size:12px;color:var(--accent-2);margin-top:4px"><strong>Next:</strong> ${esc(c.nextAction)}</div>` : ""}
                  </div>
                `).join("")}
              </div>
            ` : `<div style="font-size:13px;color:var(--text-muted)">No 1:1 or check-in logs recorded yet.</div>`}
          </div>
        </div>
      </div>
    `;

    document.getElementById("mem-back-btn").addEventListener("click", () => {
      ui.selectedMemberId = null;
      renderTeam();
    });
    document.getElementById("mem-add-card-btn").addEventListener("click", () => openDetailCardModal(m.id));
    document.getElementById("mem-add-card-btn-2").addEventListener("click", () => openDetailCardModal(m.id));
    document.getElementById("mem-add-log-btn").addEventListener("click", () => openCheckinModal(null, { memberId: m.id }));
    document.getElementById("mem-add-log-btn-2").addEventListener("click", () => openCheckinModal(null, { memberId: m.id }));
    document.getElementById("mem-add-issue-btn").addEventListener("click", () => openIssueModal(null, { ownerId: m.id }));
  }

  function openDetailCardModal(memberId, cardId = null) {
    const member = state.members.find((x) => x.id === memberId);
    if (!member) return;
    member.detailCards = Array.isArray(member.detailCards) ? member.detailCards : [];
    const editing = cardId ? member.detailCards.find((c) => c.id === cardId) : null;
    const card = editing || { label: "", value: "" };

    openModal(editing ? `Edit Detail Card — ${member.name}` : `Add Detail Card — ${member.name}`, `
      <form id="detail-card-form" class="form-grid" autocomplete="off">
        <div class="form-field full">
          <label for="dc-label">Card Title / Field Name *</label>
          <input id="dc-label" autocomplete="off" required value="${esc(card.label)}" placeholder="e.g. Shift Timing, Phone, Department, Location, Device..." />
        </div>
        <div class="form-field full">
          <label for="dc-value">Details / Value *</label>
          <textarea id="dc-value" required rows="3" placeholder="Enter details for ${esc(member.name)}...">${esc(card.value)}</textarea>
        </div>
        <div class="form-actions full">
          <button type="button" class="btn btn-secondary" id="dc-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${editing ? "Save Card" : "Add Detail Card"}</button>
        </div>
      </form>
    `);

    document.getElementById("dc-cancel").addEventListener("click", closeModal);
    document.getElementById("detail-card-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const label = document.getElementById("dc-label").value.trim();
      const value = document.getElementById("dc-value").value.trim();
      if (!label || !value) return;
      if (editing) {
        editing.label = label;
        editing.value = value;
        showToast("Detail card updated.");
      } else {
        member.detailCards.push({ id: uid("card"), label, value });
        showToast("Detail card added.");
      }
      closeModal();
      commit();
    });
  }

  // ---- Workload & Capacity View ----
  function renderWorkload() {
    const strip = document.getElementById("workload-summary-strip");
    const list = document.getElementById("workload-list");
    const unassigned = state.tasks.filter((t) => getTaskAssignees(t).length === 0 && !isTaskCompleted(t));

    const overCap = state.members.filter((m) => {
      const activeCount = state.tasks.filter((t) => taskMatchesMember(t, m.id) && !isTaskCompleted(t)).length;
      return activeCount > (Number(m.capacity) || 5);
    }).length;

    const avgLoad = state.members.length
      ? Math.round(state.members.reduce((sum, m) => {
          const active = state.tasks.filter((t) => taskMatchesMember(t, m.id) && !isTaskCompleted(t)).length;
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
        <div class="kpi-label">Avg Load</div>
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
        <div class="kpi-label">Open Tasks</div>
        <div class="kpi-value">${state.tasks.filter((t) => !isTaskCompleted(t)).length}</div>
        <div class="kpi-sub">Pending EOD completion</div>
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
      const activeTasks = state.tasks.filter((t) => taskMatchesMember(t, m.id) && !isTaskCompleted(t));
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
              <div style="font-weight:700;font-size:14px">${activeTasks.length} / ${cap} open tasks</div>
              <div style="font-size:11.5px;color:${utilPct > 100 ? "var(--danger)" : "var(--text-muted)"}">${utilPct > 100 ? "Over capacity — consider reassigning" : "Healthy capacity"}</div>
            </div>
          </div>
          <div class="progress-bar-track">
            <div class="progress-bar-fill ${barClass}" style="width:${barPct}%"></div>
          </div>
          ${activeTasks.length
            ? `<div class="stack-list">${activeTasks.map((t) => renderWorkloadTaskRow(t)).join("")}</div>`
            : `<div style="font-size:12.5px;color:var(--text-muted)">No open tasks assigned. <button type="button" class="btn btn-ghost btn-sm" data-assign-to-member="${esc(m.id)}">+ Assign Task</button></div>`}
        </div>
      `);
    });

    list.innerHTML = parts.join("");
  }

  function renderWorkloadTaskRow(t) {
    const eod = getTaskEod(t);
    const assignees = getTaskAssignees(t);
    return `
      <div class="workload-task-row">
        <div style="display:flex;align-items:center;gap:8px;min-width:200px;flex:1;cursor:pointer" data-open-drawer="task" data-id="${esc(t.id)}">
          <span class="mono-id">${esc(t.code)}</span>
          <span style="font-weight:600">${esc(t.title)}</span>
          <span class="badge ${statusBadgeClass(eod)}">EOD: ${esc(eod)}</span>
          ${assignees.length > 1 ? `<span class="tag-chip">${assignees.length} people</span>` : ""}
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <span style="font-size:12px;color:var(--text-muted)">Owner:</span>
          <select class="select-compact" data-reassign-task="${esc(t.id)}" aria-label="Reassign task">
            <option value="">Unassigned</option>
            ${state.members.map((m) => `<option value="${esc(m.id)}" ${assignees[0] === m.id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}
          </select>
          <button type="button" class="btn btn-danger btn-sm" data-delete-task="${esc(t.id)}" title="Remove task">Remove</button>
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
          <p>No team logs recorded yet. Log 1:1 notes, EOD standup summaries, wins, or blockers here.</p>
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
    const moduleMap = new Map(state.modules.map((m) => [m.id, m]));
    const memberMap = new Map(state.members.map((m) => [m.id, m]));

    if (type === "task") {
      const task = state.tasks.find((t) => t.id === id);
      if (!task) { closeDrawer(); return; }
      const proj = projectMap.get(task.projectId);
      const mod = task.moduleId ? moduleMap.get(task.moduleId) : null;
      const assignees = getTaskAssignees(task).map((mid) => memberMap.get(mid)?.name).filter(Boolean);
      const linkedIssues = state.issues.filter((i) => i.taskId === task.id);
      const eod = getTaskEod(task);

      document.getElementById("drawer-item-id").textContent = task.code;
      document.getElementById("drawer-title").textContent = task.title;

      body.innerHTML = `
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <span class="badge ${statusBadgeClass(task.status)}">${esc(task.status)}</span>
          <span class="badge ${statusBadgeClass(eod)}">EOD: ${esc(eod)}</span>
          <span class="badge ${statusBadgeClass(task.priority)}">${esc(task.priority)} Priority</span>
        </div>

        <div class="entity-stats">
          <div>
            <div class="entity-stat-label">Project / Module</div>
            <div class="entity-stat-val" style="font-size:13px">${esc(proj ? proj.name : "Separate Task")}${mod ? ` › ${esc(mod.name)}` : ""}</div>
          </div>
          <div>
            <div class="entity-stat-label">Assigned To</div>
            <div class="entity-stat-val" style="font-size:13px">${esc(assignees.length ? assignees.join(", ") : "Unassigned")}</div>
          </div>
          <div>
            <div class="entity-stat-label">Task Date</div>
            <div class="entity-stat-val" style="font-size:13px">${esc(getTaskDate(task))}</div>
          </div>
        </div>

        ${mod ? `
          <div class="module-row">
            <div class="module-row-top">
              <span style="font-size:12.5px;font-weight:600">Module Lifecycle: ${esc(mod.name)}</span>
              <select class="inline-select" id="drawer-module-stage" aria-label="Module lifecycle stage">
                ${LIFECYCLE_STAGES.map((st) => `<option value="${st}" ${mod.stage === st ? "selected" : ""}>${st}</option>`).join("")}
              </select>
            </div>
            ${renderLifecycleBar(mod.stage)}
          </div>
        ` : ""}

        <div class="form-grid">
          <div class="form-field">
            <label for="drawer-eod-select">EOD Outcome</label>
            <select id="drawer-eod-select">
              ${EOD_STATUSES.map((s) => `<option value="${s}" ${eod === s ? "selected" : ""}>${s}</option>`).join("")}
            </select>
          </div>
          <div class="form-field">
            <label for="drawer-eod-note">EOD Note</label>
            <input id="drawer-eod-note" autocomplete="off" value="${esc(task.eodNote || "")}" placeholder="Completed, pending reason, etc." />
          </div>
        </div>

        <div class="form-field">
          <label>Summary / Manager Notes</label>
          <textarea id="drawer-notes-input" rows="3">${esc(task.notes || "")}</textarea>
          <div style="display:flex;justify-content:flex-end;margin-top:4px">
            <button type="button" class="btn btn-secondary btn-sm" id="drawer-save-notes">Save EOD &amp; Summary</button>
          </div>
        </div>

        <form id="drawer-log-form" class="form-field" autocomplete="off">
          <label>Add Check-In Note (Timestamped)</label>
          <textarea id="drawer-new-log" rows="2" placeholder="Record update, blocker, or EOD comment..."></textarea>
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

      if (mod) {
        document.getElementById("drawer-module-stage").addEventListener("change", (e) => {
          setModuleStage(mod.id, e.target.value);
        });
      }
      document.getElementById("drawer-eod-select").addEventListener("change", (e) => {
        setTaskEod(task.id, e.target.value);
      });
      document.getElementById("drawer-save-notes").addEventListener("click", () => {
        task.eodNote = document.getElementById("drawer-eod-note").value.trim();
        task.notes = document.getElementById("drawer-notes-input").value.trim();
        task.updatedAt = nowStamp();
        commit();
        showToast("EOD & summary notes updated.");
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
        openIssueModal(null, { projectId: task.projectId, taskId: task.id, ownerId: getTaskAssignees(task)[0] || "" });
      });
      document.getElementById("drawer-edit-item").addEventListener("click", () => openTaskModal(task.id));
      document.getElementById("drawer-delete-item").addEventListener("click", () => deleteTask(task.id));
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

        <form id="drawer-issue-log-form" class="form-field" autocomplete="off">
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

  function renderMemberCheckboxes(containerId, selectedIds) {
    if (!state.members.length) {
      return `<div style="font-size:12px;color:var(--text-muted)">No team members yet. Add members in Team Roster first.</div>`;
    }
    const selSet = new Set(selectedIds || []);
    return `
      <div class="multi-check-grid" id="${containerId}">
        ${state.members.map((m) => `
          <label class="member-check-pill">
            <input type="checkbox" value="${esc(m.id)}" ${selSet.has(m.id) ? "checked" : ""} />
            <span class="avatar" style="width:20px;height:20px;font-size:10px;background:${esc(m.color || "#6366f1")}">${esc(initials(m.name))}</span>
            <span>${esc(m.name)}</span>
          </label>
        `).join("")}
      </div>
    `;
  }

  function getCheckedValues(containerId) {
    const el = document.getElementById(containerId);
    if (!el) return [];
    return Array.from(el.querySelectorAll('input[type="checkbox"]:checked')).map((cb) => cb.value);
  }

  function openModuleModal(moduleId = null, defaultProjectId = "") {
    const editing = moduleId ? state.modules.find((m) => m.id === moduleId) : null;
    const mod = editing || {
      projectId: defaultProjectId || (ui.projectId !== "all" ? ui.projectId : (state.projects[0]?.id || "")),
      name: "",
      stage: "Planning",
      assigneeIds: [],
      targetDate: "",
      notes: ""
    };

    openModal(editing ? `Edit ${editing.code}` : "Add Project Module", `
      <form id="module-form" class="form-grid" autocomplete="off">
        <div class="form-field">
          <label for="mod-project">Project *</label>
          <select id="mod-project" required>
            ${state.projects.map((p) => `<option value="${esc(p.id)}" ${mod.projectId === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="mod-stage">Development Lifecycle</label>
          <select id="mod-stage">
            ${LIFECYCLE_STAGES.map((st) => `<option value="${st}" ${mod.stage === st ? "selected" : ""}>${st}</option>`).join("")}
          </select>
        </div>
        <div class="form-field full">
          <label for="mod-name">Module Name *</label>
          <input id="mod-name" autocomplete="off" required value="${esc(mod.name)}" placeholder="e.g. Auth & SSO, Payment Gateway, Admin UI" />
        </div>
        <div class="form-field full">
          <label>Assigned Team Members (Select 1 or multiple)</label>
          ${renderMemberCheckboxes("mod-assignees", mod.assigneeIds)}
        </div>
        <div class="form-field">
          <label for="mod-target">Target Date (Optional)</label>
          <input id="mod-target" type="date" value="${esc(mod.targetDate || "")}" />
        </div>
        <div class="form-field full">
          <label for="mod-notes">Scope / Lifecycle Notes</label>
          <textarea id="mod-notes" rows="2" placeholder="Deliverables, dependencies, or current stage notes...">${esc(mod.notes || "")}</textarea>
        </div>
        <div class="form-actions full" style="justify-content:${editing ? "space-between" : "flex-end"}">
          ${editing ? `<button type="button" class="btn btn-danger btn-sm" id="mod-delete">Delete Module</button>` : ""}
          <div style="display:flex;gap:8px">
            <button type="button" class="btn btn-secondary" id="mod-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">${editing ? "Save Module" : "Add Module"}</button>
          </div>
        </div>
      </form>
    `);

    document.getElementById("mod-cancel").addEventListener("click", closeModal);
    if (editing) {
      document.getElementById("mod-delete").addEventListener("click", () => {
        if (confirm(`Delete module ${editing.code}: "${editing.name}"? Linked tasks will remain on the project.`)) {
          state.modules = state.modules.filter((m) => m.id !== editing.id);
          state.tasks.forEach((t) => { if (t.moduleId === editing.id) t.moduleId = ""; });
          closeModal();
          commit();
          showToast(`Deleted ${editing.code}.`);
        }
      });
    }
    document.getElementById("module-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const name = document.getElementById("mod-name").value.trim();
      const projectId = document.getElementById("mod-project").value;
      if (!name || !projectId) return;
      const payload = {
        projectId,
        name,
        stage: document.getElementById("mod-stage").value,
        assigneeIds: getCheckedValues("mod-assignees"),
        targetDate: document.getElementById("mod-target").value,
        notes: document.getElementById("mod-notes").value.trim(),
        updatedAt: nowStamp()
      };
      if (editing) {
        Object.assign(editing, payload);
        syncCarryOverChain(editing);
        showToast(`Updated ${editing.code}`);
      } else {
        const seq = state.meta.nextModSeq++;
        const code = `MOD-${String(seq).padStart(3, "0")}`;
        state.modules.push({ id: uid("mod"), code, ...payload });
        showToast(`Added ${code}`);
      }
      closeModal();
      commit();
    });
  }

  function openTaskModal(taskId = null, defaults = {}) {
    const editing = taskId ? state.tasks.find((t) => t.id === taskId) : null;
    const defaultProject = defaults.projectId !== undefined ? defaults.projectId : (ui.projectId !== "all" ? ui.projectId : "");
    const defaultModule = defaults.moduleId !== undefined ? defaults.moduleId : "";
    const defaultAssignees = defaults.assigneeIds !== undefined
      ? defaults.assigneeIds
      : (defaults.assigneeId !== undefined ? (defaults.assigneeId ? [defaults.assigneeId] : []) : (ui.memberId !== "all" ? [ui.memberId] : []));

    const defaultTitle = defaults.title !== undefined ? defaults.title : "";
    const t = editing || {
      title: defaultTitle,
      projectId: defaultProject,
      moduleId: defaultModule,
      assigneeIds: defaultAssignees,
      priority: "Medium",
      status: "To Do",
      eodStatus: "Pending",
      eodNote: "",
      taskDate: ui.view === "daily" ? ui.dailyDate : todayIso(),
      dueDate: "",
      notes: ""
    };

    const initialAssignees = editing ? getTaskAssignees(editing) : (t.assigneeIds || []);

    openModal(editing ? `Edit ${editing.code}` : "Assign Task", `
      <form id="task-form" class="form-grid" autocomplete="off">
        <div class="form-field full">
          <label for="tf-title">Task Title *</label>
          <input id="tf-title" autocomplete="off" required value="${esc(t.title)}" placeholder="e.g. Deploy staging fix or build auth callback" />
        </div>
        <div class="form-field">
          <label for="tf-project">Project (Optional — blank for separate task)</label>
          <select id="tf-project">
            <option value="">Separate Task (No Project)</option>
            ${state.projects.map((p) => `<option value="${esc(p.id)}" ${t.projectId === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="tf-module">Module &amp; Lifecycle (Optional)</label>
          <select id="tf-module"></select>
        </div>
        <div class="form-field full">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <label>Assign To (1 or multiple team members)</label>
            <button type="button" class="btn btn-ghost btn-sm" id="tf-use-mod-team" hidden>Use Module Team</button>
          </div>
          ${renderMemberCheckboxes("tf-assignees", initialAssignees)}
        </div>
        <div class="form-field">
          <label for="tf-taskdate">Task Date (Daily EOD)</label>
          <input id="tf-taskdate" type="date" value="${esc(getTaskDate(t))}" />
        </div>
        <div class="form-field">
          <label for="tf-due">Due Date (Optional)</label>
          <input id="tf-due" type="date" value="${esc(t.dueDate || "")}" />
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
          <label for="tf-eod">EOD Outcome</label>
          <select id="tf-eod">
            ${EOD_STATUSES.map((s) => `<option value="${s}" ${getTaskEod(t) === s ? "selected" : ""}>${s}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="tf-eodnote">EOD Note</label>
          <input id="tf-eodnote" autocomplete="off" value="${esc(t.eodNote || "")}" placeholder="Quick EOD remark..." />
        </div>
        <div class="form-field full">
          <label for="tf-notes">Task Details / Manager Notes</label>
          <textarea id="tf-notes" rows="2" placeholder="Instructions, expectations, or context...">${esc(t.notes || "")}</textarea>
        </div>
        <div class="form-actions full" style="justify-content:${editing ? "space-between" : "flex-end"}">
          ${editing ? `<button type="button" class="btn btn-danger btn-sm" id="tf-delete">Delete Task</button>` : ""}
          <div style="display:flex;gap:8px">
            <button type="button" class="btn btn-secondary" id="tf-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">${editing ? "Save Changes" : "Assign Task"}</button>
          </div>
        </div>
      </form>
    `);

    const projSel = document.getElementById("tf-project");
    const modSel = document.getElementById("tf-module");
    const useModBtn = document.getElementById("tf-use-mod-team");

    function refreshTaskModalModules(desiredModId) {
      const pid = projSel.value;
      const pMods = pid ? state.modules.filter((m) => m.projectId === pid) : [];
      modSel.innerHTML = `<option value="">None</option>` +
        pMods.map((m) => `<option value="${esc(m.id)}">${esc(m.name)} (${esc(m.stage)})</option>`).join("");
      modSel.value = pMods.some((m) => m.id === desiredModId) ? desiredModId : "";
      modSel.disabled = !pid || pMods.length === 0;
      refreshModTeamBtn();
    }

    function refreshModTeamBtn() {
      const mod = modSel.value ? state.modules.find((m) => m.id === modSel.value) : null;
      useModBtn.hidden = !(mod && mod.assigneeIds.length > 0);
    }

    refreshTaskModalModules(t.moduleId || "");
    projSel.addEventListener("change", () => refreshTaskModalModules(""));
    modSel.addEventListener("change", refreshModTeamBtn);
    useModBtn.addEventListener("click", () => {
      const mod = modSel.value ? state.modules.find((m) => m.id === modSel.value) : null;
      if (!mod) return;
      const set = new Set(mod.assigneeIds);
      document.querySelectorAll('#tf-assignees input[type="checkbox"]').forEach((cb) => {
        cb.checked = set.has(cb.value);
      });
    });

    document.getElementById("tf-cancel").addEventListener("click", closeModal);
    if (editing) {
      document.getElementById("tf-delete").addEventListener("click", () => {
        if (deleteTask(editing.id)) closeModal();
      });
    }
    document.getElementById("tf-status").addEventListener("change", (e) => {
      if (e.target.value === "Done") document.getElementById("tf-eod").value = "Completed";
      if (e.target.value === "Blocked") document.getElementById("tf-eod").value = "Blocked";
    });
    document.getElementById("tf-eod").addEventListener("change", (e) => {
      if (e.target.value === "Completed") document.getElementById("tf-status").value = "Done";
      if (e.target.value === "Blocked") document.getElementById("tf-status").value = "Blocked";
    });
    document.getElementById("task-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const title = document.getElementById("tf-title").value.trim();
      if (!title) return;
      let status = document.getElementById("tf-status").value;
      let eodStatus = document.getElementById("tf-eod").value;
      if (status === "Done" && eodStatus !== "Completed") eodStatus = "Completed";
      if (eodStatus === "Completed" && status !== "Done") status = "Done";

      const assigneeIds = getCheckedValues("tf-assignees");
      const taskDate = document.getElementById("tf-taskdate").value || todayIso();
      const payload = {
        title,
        projectId: projSel.value,
        moduleId: modSel.value,
        assigneeIds,
        assigneeId: assigneeIds[0] || "",
        priority: document.getElementById("tf-priority").value,
        status,
        eodStatus,
        eodNote: document.getElementById("tf-eodnote").value.trim(),
        taskDate,
        assignedDate: editing ? (editing.assignedDate || taskDate) : taskDate,
        dueDate: document.getElementById("tf-due").value,
        notes: document.getElementById("tf-notes").value.trim(),
        updatedAt: nowStamp()
      };

      if (editing) {
        Object.assign(editing, payload);
        syncCarryOverChain(editing);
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
      <form id="issue-form" class="form-grid" autocomplete="off">
        <div class="form-field full">
          <label for="if-title">Issue Title *</label>
          <input id="if-title" autocomplete="off" required value="${esc(iss.title)}" placeholder="e.g. Staging database connection timeout" />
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
        syncCarryOverChain(editing);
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
      targetDate: shiftDate(todayIso(), 30),
      color: COLORS[state.projects.length % COLORS.length],
      description: ""
    };

    openModal(editing ? "Edit Project" : "New Project", `
      <form id="project-form" class="form-grid" autocomplete="off">
        <div class="form-field full">
          <label for="pf-name">Project Name *</label>
          <input id="pf-name" autocomplete="off" required value="${esc(p.name)}" placeholder="e.g. Platform Launch" />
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
        if (confirm(`Delete project "${editing.name}" and its modules? Linked tasks will become Separate Tasks.`)) {
          state.projects = state.projects.filter((x) => x.id !== editing.id);
          state.modules = state.modules.filter((m) => m.projectId !== editing.id);
          state.tasks.forEach((t) => { if (t.projectId === editing.id) { t.projectId = ""; t.moduleId = ""; } });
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
      <form id="member-form" class="form-grid" autocomplete="off">
        <div class="form-field">
          <label for="mf-name">Full Name *</label>
          <input id="mf-name" autocomplete="off" required value="${esc(m.name)}" placeholder="Enter member name" />
        </div>
        <div class="form-field">
          <label for="mf-role">Role / Title</label>
          <input id="mf-role" autocomplete="off" value="${esc(m.role || "")}" placeholder="e.g. Backend Engineer" />
        </div>
        <div class="form-field">
          <label for="mf-contact">Email or Handle</label>
          <input id="mf-contact" autocomplete="off" value="${esc(m.contact || "")}" placeholder="Optional contact info" />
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
          <input id="mf-skills" autocomplete="off" value="${esc(m.skills || "")}" placeholder="e.g. APIs, UI, QA" />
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
        if (confirm(`Remove "${editing.name}" from roster? They will be unassigned from modules and tasks.`)) {
          state.members = state.members.filter((x) => x.id !== editing.id);
          state.modules.forEach((mod) => {
            mod.assigneeIds = (mod.assigneeIds || []).filter((id) => id !== editing.id);
          });
          state.tasks.forEach((t) => {
            t.assigneeIds = getTaskAssignees(t).filter((id) => id !== editing.id);
            t.assigneeId = t.assigneeIds[0] || "";
          });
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

  function openCheckinModal(checkinId = null, defaults = {}) {
    const editing = checkinId ? state.checkins.find((c) => c.id === checkinId) : null;
    const c = editing || {
      date: todayIso(),
      type: "1:1",
      memberId: defaults.memberId !== undefined ? defaults.memberId : (ui.memberId !== "all" ? ui.memberId : ""),
      projectId: defaults.projectId !== undefined ? defaults.projectId : (ui.projectId !== "all" ? ui.projectId : ""),
      summary: "",
      nextAction: ""
    };

    openModal(editing ? `Edit ${editing.code}` : "New 1:1 / Team Log", `
      <form id="checkin-form" class="form-grid" autocomplete="off">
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
          <textarea id="cf-summary" required rows="3" placeholder="Wins, EOD updates, concerns, or 1:1 notes...">${esc(c.summary || "")}</textarea>
        </div>
        <div class="form-field full">
          <label for="cf-next">Follow-Up / Next Action</label>
          <input id="cf-next" autocomplete="off" value="${esc(c.nextAction || "")}" placeholder="e.g. Unblock API access by Thursday" />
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
        syncCarryOverChain(editing);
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
    const dailyTasks = getDailyTasks(ui.dailyDate);
    const filterDesc = buildFilterSummary();

    openModal("Extract Sheet & Backups", `
      <div class="export-option-card">
        <div>
          <h3>Full lightbrigade's logs Workbook (.xlsx)</h3>
          <p>5 formatted sheets: <strong>Executive Summary</strong>, <strong>Tasks &amp; EOD</strong> (${state.tasks.length}), <strong>Issues &amp; Blockers</strong> (${state.issues.length}), <strong>1-1 &amp; Team Logs</strong> (${state.checkins.length}), and <strong>Projects &amp; Team</strong> (including ${state.modules.length} Modules &amp; Lifecycles).</p>
        </div>
        <button type="button" class="btn btn-primary" id="exp-full-xlsx">Download .xlsx</button>
      </div>

      <div class="export-option-card">
        <div>
          <h3>Selected Day EOD Sheet (.xlsx)</h3>
          <p>Exports tasks scheduled for <strong>${esc(ui.dailyDate)}</strong> (${dailyTasks.length} tasks) with EOD completion outcomes.</p>
        </div>
        <button type="button" class="btn btn-secondary" id="exp-day-xlsx">Download Day</button>
      </div>

      <div class="export-option-card">
        <div>
          <h3>Filtered View Workbook (.xlsx)</h3>
          <p>Exports current scope (<strong>${esc(filterDesc)}</strong>) — ${filteredTasks.length} tasks, ${filteredIssues.length} issues.</p>
        </div>
        <button type="button" class="btn btn-secondary" id="exp-filtered-xlsx">Download Filtered</button>
      </div>

      <div class="export-option-card">
        <div>
          <h3>Tasks &amp; EOD (.csv)</h3>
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
          <p>Portable JSON snapshot of all tasks, modules, logs, issues, projects, and team members.</p>
        </div>
        <button type="button" class="btn btn-secondary" id="exp-json">Download JSON</button>
      </div>
    `);

    document.getElementById("exp-full-xlsx").addEventListener("click", () => { exportFullWorkbook(); closeModal(); });
    document.getElementById("exp-day-xlsx").addEventListener("click", () => { exportDayWorkbook(); closeModal(); });
    document.getElementById("exp-filtered-xlsx").addEventListener("click", () => { exportFilteredWorkbook(); closeModal(); });
    document.getElementById("exp-tasks-csv").addEventListener("click", () => {
      const f = window.PulseExporter.exportTasksCsv({ projects: state.projects, modules: state.modules, members: state.members, tasks: filteredTasks, issues: state.issues });
      showToast(`Exported ${f}`);
      closeModal();
    });
    document.getElementById("exp-issues-csv").addEventListener("click", () => {
      const f = window.PulseExporter.exportIssuesCsv({ projects: state.projects, members: state.members, tasks: state.tasks, issues: filteredIssues });
      showToast(`Exported ${f}`);
      closeModal();
    });
    document.getElementById("exp-json").addEventListener("click", () => { downloadJsonBackup(); closeModal(); });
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
    if (ui.taskScope !== "all") parts.push(`Scope: ${ui.taskScope}`);
    if (ui.taskStatus !== "all") parts.push(`Status: ${ui.taskStatus}`);
    if (ui.taskPriority !== "all") parts.push(`Priority: ${ui.taskPriority}`);
    if (ui.taskOverdueOnly) parts.push("Overdue Only");
    if (ui.search.trim()) parts.push(`Search: "${ui.search.trim()}"`);
    return parts.length ? parts.join(" · ") : "All Records";
  }

  function exportFullWorkbook() {
    const filename = window.PulseExporter.exportWorkbook({
      projects: state.projects,
      modules: state.modules,
      members: state.members,
      tasks: state.tasks,
      issues: state.issues,
      checkins: state.checkins,
      filterSummary: "Full Workspace (All Records)"
    });
    showToast(`Exported ${filename}`);
  }

  function exportDayWorkbook() {
    const dayTasks = getDailyTasks(ui.dailyDate);
    const filename = window.PulseExporter.exportWorkbook({
      projects: getScopedProjects(),
      modules: getScopedModules(),
      members: getScopedMembers(),
      tasks: dayTasks,
      issues: getFilteredIssues(),
      checkins: state.checkins.filter((c) => c.date === ui.dailyDate),
      filterSummary: `Daily EOD Report (${ui.dailyDate})`
    });
    showToast(`Exported ${filename}`);
  }

  function exportFilteredWorkbook() {
    const filename = window.PulseExporter.exportWorkbook({
      projects: getScopedProjects(),
      modules: getScopedModules(),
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
  function deleteTask(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return false;
    if (!confirm(`Remove task ${task.code}: "${task.title}"?`)) return false;
    state.tasks = state.tasks.filter((t) => t.id !== taskId);
    state.issues.forEach((i) => { if (i.taskId === taskId) i.taskId = ""; });
    if (ui.drawerItem?.type === "task" && ui.drawerItem.id === taskId) closeDrawer();
    commit();
    showToast(`Removed ${task.code}.`);
    return true;
  }

  function setModuleStage(moduleId, stage) {
    const mod = state.modules.find((m) => m.id === moduleId);
    if (!mod) return;
    mod.stage = stage;
    mod.updatedAt = nowStamp();
    commit();
    showToast(`${mod.name} → ${stage}`);
  }

  function syncCarryOverChain(task) {
    if (!task || !task.carriedFromId) return;
    const completed = isTaskCompleted(task);
    const doneDate = getTaskDate(task);
    const visited = new Set([task.id]);
    let curId = task.carriedFromId;
    let syncedCount = 0;

    while (curId && !visited.has(curId)) {
      visited.add(curId);
      const parent = state.tasks.find((x) => x.id === curId);
      if (!parent) break;
      if (completed) {
        parent.status = "Done";
        parent.eodStatus = "Completed";
        parent.completedViaCarryOverDate = doneDate;
        if (!parent.eodNote) {
          parent.eodNote = `Completed on ${doneDate}`;
        }
        parent.updatedAt = nowStamp();
        syncedCount++;
      } else if (parent.completedViaCarryOverDate) {
        parent.status = "To Do";
        parent.eodStatus = "Carry Over";
        if (parent.eodNote === `Completed on ${parent.completedViaCarryOverDate}`) {
          parent.eodNote = "";
        }
        delete parent.completedViaCarryOverDate;
        parent.updatedAt = nowStamp();
      }
      curId = parent.carriedFromId;
    }
    if (completed && syncedCount > 0) {
      showToast(`Completed! Synced ${syncedCount} earlier carried-over task(s) as Completed.`);
    }
  }

  function toggleTaskEod(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (isTaskCompleted(task)) {
      task.eodStatus = "Pending";
      if (task.status === "Done") task.status = "In Progress";
    } else {
      task.eodStatus = "Completed";
      task.status = "Done";
    }
    task.updatedAt = nowStamp();
    syncCarryOverChain(task);
    commit();
  }

  function setTaskEod(taskId, eodVal) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    task.eodStatus = eodVal;
    if (eodVal === "Completed") task.status = "Done";
    else if (eodVal === "Blocked") task.status = "Blocked";
    else if (task.status === "Done") task.status = "In Progress";
    task.updatedAt = nowStamp();
    syncCarryOverChain(task);
    commit();
  }

  function carryOverUnfinishedDay() {
    const allDayTasks = getDailyTasks(ui.dailyDate);
    const unfinished = allDayTasks.filter((t) => !isTaskCompleted(t));
    if (!unfinished.length) {
      showToast(`No unfinished tasks on ${ui.dailyDate}.`);
      return;
    }

    const defaultNext = shiftDate(ui.dailyDate, 1);
    const projectMap = new Map(state.projects.map((p) => [p.id, p]));
    const alreadyCarried = (t, targetDate) =>
      t.carriedToDate === targetDate ||
      state.tasks.some((other) => other.carriedFromId === t.id && getTaskDate(other) === targetDate);

    openModal(`Carry Over Unfinished (${ui.dailyDate})`, `
      <form id="carryover-form" class="form-grid" autocomplete="off">
        <div class="form-field">
          <label for="co-target-date">Carry Over To Date</label>
          <input id="co-target-date" type="date" required value="${esc(defaultNext)}" />
        </div>
        <div class="form-field" style="justify-content:flex-end">
          <label class="checkbox-inline" style="margin-top:22px">
            <input type="checkbox" id="co-switch-view" checked />
            <span>Open target date after carry over</span>
          </label>
        </div>
        <div class="form-field full">
          <label>Select Unfinished Tasks to Carry Over (${unfinished.length})</label>
          <div class="stack-list" style="max-height:240px;overflow-y:auto;padding-right:4px" id="co-task-list">
            ${unfinished.map((t) => {
              const proj = projectMap.get(t.projectId);
              const eod = getTaskEod(t);
              const dup = alreadyCarried(t, defaultNext);
              return `
                <label class="daily-task-row" style="cursor:pointer;padding:8px 10px">
                  <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1">
                    <input type="checkbox" value="${esc(t.id)}" ${dup ? "" : "checked"} style="accent-color:var(--accent)" />
                    <span class="mono-id">${esc(t.code)}</span>
                    <span style="font-weight:600;font-size:13px">${esc(t.title)}</span>
                    ${proj ? `<span class="tag-chip">${esc(proj.name)}</span>` : `<span class="tag-chip">Separate</span>`}
                  </div>
                  <span class="badge ${statusBadgeClass(eod)}">${dup ? "Already carried" : `EOD: ${esc(eod)}`}</span>
                </label>
              `;
            }).join("")}
          </div>
        </div>
        <div class="form-actions full">
          <button type="button" class="btn btn-secondary" id="co-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Carry Over Selected →</button>
        </div>
      </form>
    `);

    document.getElementById("co-cancel").addEventListener("click", closeModal);
    document.getElementById("carryover-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const targetDate = document.getElementById("co-target-date").value;
      if (!targetDate) return;
      if (targetDate === ui.dailyDate) {
        showToast("Choose a different date to carry tasks over to.");
        return;
      }

      const selectedIds = Array.from(document.querySelectorAll('#co-task-list input[type="checkbox"]:checked')).map((cb) => cb.value);
      if (!selectedIds.length) {
        showToast("Select at least one task to carry over.");
        return;
      }

      let count = 0;
      selectedIds.forEach((tid) => {
        const t = state.tasks.find((x) => x.id === tid);
        if (!t) return;
        t.eodStatus = "Carry Over";
        t.carriedToDate = targetDate;
        t.updatedAt = nowStamp();

        const seq = state.meta.nextTaskSeq++;
        const code = `TSK-${String(seq).padStart(3, "0")}`;
        const assigneeIds = [...getTaskAssignees(t)];
        state.tasks.unshift({
          ...t,
          id: uid("tsk"),
          code,
          assigneeIds,
          assigneeId: assigneeIds[0] || "",
          taskDate: targetDate,
          status: t.status === "Blocked" ? "Blocked" : "To Do",
          eodStatus: "Pending",
          eodNote: "",
          carriedFromId: t.id,
          carriedToDate: "",
          notes: [t.notes, `Carried over from ${t.code} (${ui.dailyDate})`].filter(Boolean).join("\n"),
          logs: [],
          updatedAt: nowStamp()
        });
        count++;
      });

      const shouldSwitch = document.getElementById("co-switch-view").checked;
      closeModal();
      if (shouldSwitch) ui.dailyDate = targetDate;
      commit();
      showToast(`Carried over ${count} task(s) to ${targetDate}.`);
    });
  }

  function switchView(viewName) {
    ui.view = viewName;
    if (viewName === "projects") ui.selectedProjectId = null;
    if (viewName === "team") ui.selectedMemberId = null;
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

    // Daily EOD events
    document.getElementById("daily-date-picker").addEventListener("change", (e) => {
      if (e.target.value) {
        ui.dailyDate = e.target.value;
        renderDaily();
      }
    });
    document.getElementById("daily-prev-day").addEventListener("click", () => {
      ui.dailyDate = shiftDate(ui.dailyDate, -1);
      renderDaily();
    });
    document.getElementById("daily-today-btn").addEventListener("click", () => {
      ui.dailyDate = todayIso();
      renderDaily();
    });
    document.getElementById("daily-next-day").addEventListener("click", () => {
      ui.dailyDate = shiftDate(ui.dailyDate, 1);
      renderDaily();
    });
    document.getElementById("dq-project").addEventListener("change", () => syncQuickModuleDropdown(false));
    document.getElementById("dq-module").addEventListener("change", () => syncQuickModuleDropdown(true));
    document.getElementById("daily-carryover-btn").addEventListener("click", carryOverUnfinishedDay);
    document.getElementById("daily-export-xlsx").addEventListener("click", exportDayWorkbook);

    document.getElementById("daily-quick-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const titleInput = document.getElementById("dq-title");
      const moduleId = document.getElementById("dq-module").value;
      const selectedMod = moduleId ? state.modules.find((m) => m.id === moduleId) : null;
      let title = titleInput.value.trim();
      if (!title && selectedMod) {
        title = selectedMod.name;
      }
      if (!title) {
        showToast("Enter a task title or select a module.");
        titleInput.focus();
        return;
      }
      const memberSelVal = document.getElementById("dq-member").value;
      let assigneeIds = [];
      if (memberSelVal === "__MOD_ALL__" && moduleId) {
        assigneeIds = selectedMod ? [...selectedMod.assigneeIds] : [];
      } else if (memberSelVal) {
        assigneeIds = [memberSelVal];
      }

      const seq = state.meta.nextTaskSeq++;
      const code = `TSK-${String(seq).padStart(3, "0")}`;
      state.tasks.unshift({
        id: uid("tsk"),
        code,
        title,
        assigneeIds,
        assigneeId: assigneeIds[0] || "",
        projectId: document.getElementById("dq-project").value,
        moduleId,
        priority: document.getElementById("dq-priority").value,
        status: "To Do",
        eodStatus: "Pending",
        eodNote: "",
        taskDate: ui.dailyDate,
        assignedDate: ui.dailyDate,
        dueDate: "",
        notes: "",
        logs: [],
        updatedAt: nowStamp()
      });
      titleInput.value = "";
      commit();
      showToast(`Assigned ${code} ("${title}") for ${ui.dailyDate}`);
    });

    // Tasks mode & filters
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
    document.getElementById("task-scope-filter").addEventListener("change", (e) => {
      ui.taskScope = e.target.value;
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
      const f = window.PulseExporter.exportTasksCsv({ projects: state.projects, modules: state.modules, members: state.members, tasks: getFilteredTasks(), issues: state.issues });
      showToast(`Exported ${f}`);
    });
    document.getElementById("issues-export-csv").addEventListener("click", () => {
      const f = window.PulseExporter.exportIssuesCsv({ projects: state.projects, members: state.members, tasks: state.tasks, issues: getFilteredIssues() });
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
          state = normalizeState(parsed);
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
      if (confirm("Reset all workspace data (tasks, modules, issues, projects, team, and logs) to empty?")) {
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

      const delTaskBtn = e.target.closest("[data-delete-task]");
      if (delTaskBtn) { e.stopPropagation(); deleteTask(delTaskBtn.dataset.deleteTask); return; }

      const toggleEod = e.target.closest("[data-toggle-eod]");
      if (toggleEod) { toggleTaskEod(toggleEod.dataset.toggleEod); return; }

      const editProjBtn = e.target.closest("[data-edit-project]");
      if (editProjBtn) { openProjectModal(editProjBtn.dataset.editProject); return; }

      const filterProj = e.target.closest("[data-filter-project]");
      if (filterProj) { ui.projectId = filterProj.dataset.filterProject; switchView("tasks"); return; }

      const openProjBtn = e.target.closest("[data-open-project]");
      if (openProjBtn) {
        ui.selectedProjectId = openProjBtn.dataset.openProject;
        if (ui.view !== "projects") {
          ui.view = "projects";
          document.querySelectorAll(".nav-item").forEach((btn) => btn.classList.toggle("active", btn.dataset.view === "projects"));
          document.querySelectorAll(".view").forEach((sec) => sec.classList.toggle("active", sec.id === "view-projects"));
          window.scrollTo(0, 0);
        }
        renderProjects();
        return;
      }

      const addModBtn = e.target.closest("[data-add-module]");
      if (addModBtn) { openModuleModal(null, addModBtn.dataset.addModule); return; }

      const editModBtn = e.target.closest("[data-edit-module]");
      if (editModBtn) { openModuleModal(editModBtn.dataset.editModule); return; }

      const quickModTaskBtn = e.target.closest("[data-quick-module-task]");
      if (quickModTaskBtn) {
        const mod = state.modules.find((m) => m.id === quickModTaskBtn.dataset.quickModuleTask);
        if (mod) {
          const seq = state.meta.nextTaskSeq++;
          const code = `TSK-${String(seq).padStart(3, "0")}`;
          const today = todayIso();
          const assigneeIds = [...(mod.assigneeIds || [])];
          state.tasks.unshift({
            id: uid("tsk"),
            code,
            title: mod.name,
            assigneeIds,
            assigneeId: assigneeIds[0] || "",
            projectId: mod.projectId,
            moduleId: mod.id,
            priority: "Medium",
            status: "To Do",
            eodStatus: "Pending",
            eodNote: "",
            taskDate: today,
            assignedDate: today,
            dueDate: mod.targetDate || "",
            notes: mod.notes || "",
            logs: [],
            updatedAt: nowStamp()
          });
          commit();
          showToast(`Added ${code}: "${mod.name}" to Today's Tasks`);
        }
        return;
      }

      const addModTaskBtn = e.target.closest("[data-add-module-task]");
      if (addModTaskBtn) {
        const mod = state.modules.find((m) => m.id === addModTaskBtn.dataset.addModuleTask);
        if (mod) {
          openTaskModal(null, { title: mod.name, projectId: mod.projectId, moduleId: mod.id, assigneeIds: mod.assigneeIds || [] });
        }
        return;
      }

      const drawerTrigger = e.target.closest("[data-open-drawer]");
      if (drawerTrigger) { openDrawer(drawerTrigger.dataset.openDrawer, drawerTrigger.dataset.id); return; }

      const assignMem = e.target.closest("[data-assign-to-member]");
      if (assignMem) { openTaskModal(null, { assigneeId: assignMem.dataset.assignToMember }); return; }

      const editTaskBtn = e.target.closest("[data-edit-task]");
      if (editTaskBtn) { openTaskModal(editTaskBtn.dataset.editTask); return; }

      const editIssueBtn = e.target.closest("[data-edit-issue]");
      if (editIssueBtn) { openIssueModal(editIssueBtn.dataset.editIssue); return; }

      const editMemBtn = e.target.closest("[data-edit-member]");
      if (editMemBtn) { openMemberModal(editMemBtn.dataset.editMember); return; }

      const editCardBtn = e.target.closest("[data-edit-detail-card]");
      if (editCardBtn && ui.selectedMemberId) {
        openDetailCardModal(ui.selectedMemberId, editCardBtn.dataset.editDetailCard);
        return;
      }

      const delCardBtn = e.target.closest("[data-delete-detail-card]");
      if (delCardBtn && ui.selectedMemberId) {
        const mem = state.members.find((m) => m.id === ui.selectedMemberId);
        if (mem && confirm("Delete this detail card?")) {
          mem.detailCards = (mem.detailCards || []).filter((c) => c.id !== delCardBtn.dataset.deleteDetailCard);
          commit();
          showToast("Detail card removed.");
        }
        return;
      }

      const openMemberBtn = e.target.closest("[data-open-member]");
      if (openMemberBtn) {
        ui.selectedMemberId = openMemberBtn.dataset.openMember;
        if (ui.view !== "team") {
          ui.view = "team";
          document.querySelectorAll(".nav-item").forEach((btn) => btn.classList.toggle("active", btn.dataset.view === "team"));
          document.querySelectorAll(".view").forEach((sec) => sec.classList.toggle("active", sec.id === "view-team"));
          window.scrollTo(0, 0);
        }
        renderTeam();
        return;
      }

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

      const filterMem = e.target.closest("[data-filter-member]");
      if (filterMem) { ui.memberId = filterMem.dataset.filterMember; switchView("tasks"); }
    });

    // Delegated Changes
    document.addEventListener("change", (e) => {
      const modStageSel = e.target.closest("[data-inline-module-stage]");
      if (modStageSel) {
        setModuleStage(modStageSel.dataset.inlineModuleStage, modStageSel.value);
        return;
      }

      const taskStatusSel = e.target.closest("[data-inline-task-status]");
      if (taskStatusSel) {
        const task = state.tasks.find((t) => t.id === taskStatusSel.dataset.inlineTaskStatus);
        if (!task) return;
        task.status = taskStatusSel.value;
        if (task.status === "Done") task.eodStatus = "Completed";
        else if (task.status === "Blocked") task.eodStatus = "Blocked";
        else if (task.eodStatus === "Completed") task.eodStatus = "Pending";
        task.updatedAt = nowStamp();
        syncCarryOverChain(task);
        commit();
        return;
      }

      const eodSel = e.target.closest("[data-inline-eod]");
      if (eodSel) {
        setTaskEod(eodSel.dataset.inlineEod, eodSel.value);
        return;
      }

      const eodNoteInput = e.target.closest("[data-inline-eod-note]");
      if (eodNoteInput) {
        const task = state.tasks.find((t) => t.id === eodNoteInput.dataset.inlineEodNote);
        if (!task) return;
        task.eodNote = eodNoteInput.value.trim();
        task.updatedAt = nowStamp();
        saveStateRaw(state);
        showToast("EOD note saved.");
        return;
      }

      const reassignSel = e.target.closest("[data-reassign-task]");
      if (reassignSel) {
        const task = state.tasks.find((t) => t.id === reassignSel.dataset.reassignTask);
        if (!task) return;
        task.assigneeIds = reassignSel.value ? [reassignSel.value] : [];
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
