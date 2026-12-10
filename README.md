# lightbrigade's logs — Team & Project Command Center

A modern, single-manager web application for tracking your team, projects, assigned tasks, progress percentages, issues/blockers, and 1:1 check-in logs—with formatted multi-sheet Excel (`.xlsx`) and CSV extraction.

## How to Open

- **Option 1 (Recommended on Windows):** Double-click `start-tracker.bat` to launch the local server and open your browser at `http://localhost:8765/`.
- **Option 2 (Direct File):** Double-click `index.html` in any modern browser.

## Pages & Capabilities

- **Overview:** Dynamic command center with live completion ring, onboarding checklist, status distribution chart, team workload summary, project health, and active alerts.
- **Tasks & Progress:** Switch between **Table View** (inline status, `0–100%` sliders, quick percentage pills) and **Board View** (drag-and-drop Kanban columns). Click any task to log timestamped check-in notes.
- **Issues & Blockers:** Track risks, bugs, and bottlenecks linked to projects and tasks.
- **Projects:** Manage project leads, target dates, statuses, and automatic progress rollups.
- **Manage Team:**
  - **Team Roster:** Add/edit team members with roles, skills tags, weekly task capacity targets, and availability.
  - **Workload & Capacity:** Spot over-capacity members and reassign tasks in one click.
  - **1:1 & Team Logs:** Record standup, 1:1, feedback, and blocker notes with next actions.
- **Formatted Sheet Extraction (`.xlsx` & `.csv`):** Exports a 5-sheet Excel workbook (`Executive Summary`, `Tasks & Progress`, `Issues & Blockers`, `1-1 & Team Logs`, `Projects & Team`) with styled headers, frozen top rows, auto-filters, and color badges.
