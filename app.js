// ===== PWA v6.0 — Журнал КИПиА =====

// ---- State & Storage ----
let dicts = {};
let entries = JSON.parse(localStorage.getItem("entries") || "[]");
let viewMode = localStorage.getItem("viewMode") || "cards";
let editingId = null;
let filters = { date: "", shift: "" };
let audit = JSON.parse(localStorage.getItem("audit") || "[]");
let currentPage = window.location.pathname.split('/').pop().replace('.html', '');

const $ = (id) => document.getElementById(id);
const todayIso = () => new Date().toISOString().slice(0, 10);
const safeTime = (s) => (s && s.length >= 16 ? s.slice(11, 16) : "");

// ---- Roster helpers ----
const rosterKey = (dateIso, shiftKey, team) => `${dateIso}|${shiftKey}|${team}|roster`;

function loadRoster(dateIso, shiftKey, team) {
    try {
        return JSON.parse(localStorage.getItem(rosterKey(dateIso, shiftKey, team)) || "[]");
    } catch (e) {
        return [];
    }
}

function saveRoster(dateIso, shiftKey, team, arr) {
    localStorage.setItem(rosterKey(dateIso, shiftKey, team), JSON.stringify(arr || []));
}

// ---- Schedule (8-day cycle) ----
const SCHEDULE_ANCHOR = "2025-09-01";
const DAY_SEQ = ["Г", "В", "В", "Б", "Б", "А", "А", "Г"];
const NIGHT_SEQ = ["А", "А", "Г", "Г", "В", "В", "Б", "Б"];
let scheduleOverrides = {};

function daysBetween(d1Iso, d2Iso) {
    const d1 = new Date(d1Iso + "T00:00:00");
    const d2 = new Date(d2Iso + "T00:00:00");
    return Math.floor((d2 - d1) / 86400000);
}

function teamByCycle(isoDate, shift) {
    const idx = (((daysBetween(SCHEDULE_ANCHOR, isoDate)) % 8) + 8) % 8;
    return shift === "day" ? DAY_SEQ[idx] : NIGHT_SEQ[idx];
}

function teamFromOverrides(isoDate, shift) {
    const o = scheduleOverrides[isoDate];
    if (!o) return null;
    return shift === "day" ? o.day : o.night;
}

function computeTeam(isoDate, shift) {
    return teamFromOverrides(isoDate, shift) || teamByCycle(isoDate, shift);
}

// ---- Init App ----
function initApp() {
    initForm();
    initShiftSection();
    initTimeSelects();
    renderEntries();
}

async function bootstrap() {
    const saved = localStorage.getItem("dicts");
    if (saved) dicts = JSON.parse(saved);
    else dicts = await fetch("dicts.json?v=6.0").then(r => r.json()).catch(() => ({}));

    initApp();
    await loadScheduleOverrides();
    initNetworkMonitor();
    initHotkeys();
    initPWA();
    initLazyLoading();

    setTimeout(() => {
        if (!localStorage.getItem('welcomeShown')) {
            showToast('Добро пожаловать в Журнал КИПиА!', 'info');
            localStorage.setItem('welcomeShown', 'true');
        }
    }, 1000);
}

// ---- Init Shift/Squad ----
function initShiftSection() {
    $("dateInput").value = todayIso();
    $("shiftInput").value = "day";
    autoTeam();
    $("dateInput").addEventListener("change", autoTeam);
    $("shiftInput").addEventListener("change", autoTeam);
    $("teamInput").addEventListener("change", () => {
        updateEmployeesChips();
        renderRosterChips();
        renderPerformerChips();
    });
}

function autoTeam() {
    const date = $("dateInput").value;
    const shift = $("shiftInput").value;
    const fromOverride = teamFromOverrides(date, shift);
    const scheduled = computeTeam(date, shift);
    const hint = $("scheduleHint");

    if (scheduled) {
        $("teamInput").value = scheduled;
        hint.textContent = "По графику: " + scheduled + (fromOverride ? " (по списку)" : " (по циклу 2д-1в-2н-3в)");
    } else {
        hint.textContent = "По графику выходной/замена. Выберите бригаду вручную.";
    }

    updateEmployeesChips();
    renderRosterChips();
    renderPerformerChips();
}

function updateEmployeesChips() {
    const team = $("teamInput").value;
    const box = $("employeesChips");
    if (!box) return;
    
    box.innerHTML = "";
    const list = (dicts.employees?.[team]) || [];
    
    list.forEach(name => {
        const chip = document.createElement("div");
        chip.className = "chip selected";
        chip.textContent = name;
        chip.onclick = () => chip.classList.toggle("selected");
        box.appendChild(chip);
    });
}

// ---- Roster & Performer UI ----
function renderRosterChips() {
    const date = $("dateInput").value;
    const shiftKey = $("shiftInput").value;
    const team = $("teamInput").value;
    const base = (dicts.employees?.[team]) || [];
    let roster = loadRoster(date, shiftKey, team);

    if (!roster.length) {
        roster = base.slice();
        saveRoster(date, shiftKey, team, roster);
    }

    const box = $("rosterChips");
    if (!box) return;

    box.innerHTML = "";
    const merged = roster.concat(base.filter(x => !roster.includes(x)));

    merged.forEach(name => {
        const chip = document.createElement("div");
        chip.className = "chip";
        chip.textContent = name;
        chip.classList.toggle("selected", roster.includes(name));
        
        chip.onclick = () => {
            const sel = chip.classList.toggle("selected");
            let r = loadRoster(date, shiftKey, team);
            
            if (sel && !r.includes(name)) r.push(name);
            if (!sel) r = r.filter(n => n !== name);
            
            saveRoster(date, shiftKey, team, r);
            renderPerformerChips();
        };

        box.appendChild(chip);
    });
}

function rosterSelectAll() {
    const d = $("dateInput").value, s = $("shiftInput").value, t = $("teamInput").value;
    const base = (dicts.employees?.[t]) || [];
    saveRoster(d, s, t, base.slice());
    renderRosterChips();
    renderPerformerChips();
}

function rosterClear() {
    const d = $("dateInput").value, s = $("shiftInput").value, t = $("teamInput").value;
    saveRoster(d, s, t, []);
    renderRosterChips();
    renderPerformerChips();
}

function renderPerformerChips(preset) {
    const d = $("dateInput").value, s = $("shiftInput").value, t = $("teamInput").value;
    const roster = loadRoster(d, s, t);
    const box = $("performerChips");
    
    if (!box) return;
    box.innerHTML = "";
    
    const selected = new Set(preset || roster);
    roster.forEach(name => {
        const chip = document.createElement("div");
        chip.className = "chip";
        chip.tabIndex = 0;
        chip.textContent = name;
        chip.classList.toggle("selected", selected.has(name));
        chip.onclick = () => chip.classList.toggle("selected");
        box.appendChild(chip);
    });
}

function performerSelectAll() {
    const d = $("dateInput").value, s = $("shiftInput").value, t = $("teamInput").value;
    renderPerformerChips(loadRoster(d, s, t));
}

function performerClear() {
    renderPerformerChips([]);
}

function performerSolo() {
    const box = $("performerChips");
    if (!box) return;
    
    const chips = [...box.querySelectorAll(".chip")];
    if (!chips.length) return;
    
    const last = chips.find(c => c.matches(":focus")) || chips[chips.length - 1];
    chips.forEach(c => c.classList.remove("selected"));
    last.classList.add("selected");
}

function selectedPerformers() {
    const box = $("performerChips");
    if (!box) return [];
    
    return [...box.querySelectorAll(".chip.selected")].map(x => x.textContent);
}

// ---- Form & Dicts ----
function initForm() {
    $("modeInput").addEventListener("change", onModeChange);
    
    // Заполняем типы работ
    const workTypeSelect = $("workTypeInput");
    workTypeSelect.innerHTML = "";
    (dicts.workTypes || []).forEach(w => {
        workTypeSelect.appendChild(new Option(w, w));
    });

    // Заполняем шаблоны описаний
    const notesSelect = $("notesSelect");
    notesSelect.innerHTML = '<option value="">-- Выберите шаблон --</option>';
    (dicts.workNotes || []).forEach(n => {
        notesSelect.appendChild(new Option(n, n));
    });

    notesSelect.addEventListener('change', function() {
        if (this.value) {
            $("noteInput").value = this.value;
            updateCharCount();
        }
    });

    // Счетчик символов
    $("noteInput").addEventListener('input', updateCharCount);
    
    populateWorkshops();
    $("workshopSelect").addEventListener("change", onWorkshopChange);
    $("equipmentSelect").addEventListener("change", onEquipmentChange);
    onModeChange();
}

function updateCharCount() {
    const textarea = $("noteInput");
    const counter = $("charCount");
    const remaining = 500 - textarea.value.length;
    
    counter.textContent = remaining;
    counter.style.color = remaining < 50 ? '#ef4444' : 'inherit';
}

function onModeChange() {
    const mode = $("modeInput").value;
    $("equipmentBlock").style.display = (mode === "equipment") ? "block" : "none";
}

function populateWorkshops() {
    const sel = $("workshopSelect");
    sel.innerHTML = "";
    Object.keys(dicts.equipments || {}).forEach(w => sel.add(new Option(w, w)));
    
    if (sel.options.length) sel.selectedIndex = 0;
    onWorkshopChange();
}

function onWorkshopChange() {
    const ws = $("workshopSelect").value;
    const eqSel = $("equipmentSelect");
    eqSel.innerHTML = "";
    
    Object.keys(dicts.equipments?.[ws] || {}).forEach(eq => {
        eqSel.add(new Option(eq, eq));
    });

    if (eqSel.options.length) eqSel.selectedIndex = 0;
    onEquipmentChange();
}

function clearChips(ids) {
    ids.forEach(id => $(id) && ($(id).innerHTML = ""));
}

function chip(text, selected = false) {
    const d = document.createElement("div");
    d.className = "chip";
    if (selected) d.classList.add("selected");
    d.textContent = text;
    d.onclick = () => d.classList.toggle("selected");
    return d;
}

function onEquipmentChange() {
    clearChips(["numberChips", "partChips", "zoneChips", "deviceChips"]);
    const ws = $("workshopSelect").value;
    const eq = $("equipmentSelect").value;
    const cfg = dicts.equipments?.[ws]?.[eq];
    
    if (!cfg) return;

    const defs = cfg._defaults || {};
    const numbers = Object.keys(cfg).filter(k => k !== "_defaults");

    if (numbers.length) {
        $("numberChips").append(...numbers.map(n => chip(n)));
    }

    if (defs.parts) {
        $("partChips").append(...defs.parts.map(p => chip(p)));
    }

    if (defs.zones) {
        $("zoneChips").append(...defs.zones.map(z => chip(z)));
    }

    const devices = (defs.devices || []).concat(defs.tc ? defs.tc.map(t => "Термопара " + t) : []);
    if (devices.length) {
        $("deviceChips").append(...devices.map(dv => chip(dv)));
    }
}

// ---- Time System ----
function initTimeSelects() {
    // Заполняем часы (00-23)
    const hoursSelects = document.querySelectorAll('.time-select[id$="Hours"]');
    hoursSelects.forEach(select => {
        for (let i = 0; i < 24; i++) {
            const hour = i.toString().padStart(2, '0');
            select.appendChild(new Option(hour, hour));
        }
    });

    // Заполняем минуты с шагом 5
    const minutesSelects = document.querySelectorAll('.time-select[id$="Minutes"]');
    minutesSelects.forEach(select => {
        for (let i = 0; i < 60; i += 5) {
            const minute = i.toString().padStart(2, '0');
            select.appendChild(new Option(minute, minute));
        }
    });

    // Обработчики для горячих клавиш
    document.querySelectorAll('.time-select').forEach(select => {
        select.addEventListener('keydown', handleTimeKeyNavigation);
        select.addEventListener('wheel', handleTimeWheel, { passive: false });
    });
}

function handleTimeKeyNavigation(e) {
    const isHours = e.target.id.includes('Hours');
    const step = isHours ? 1 : 5;

    switch (e.key) {
        case 'ArrowUp':
        case 'PageUp':
            e.preventDefault();
            changeTimeValue(e.target, step);
            break;
        case 'ArrowDown':
        case 'PageDown':
            e.preventDefault();
            changeTimeValue(e.target, -step);
            break;
    }
}

function handleTimeWheel(e) {
    if (document.activeElement.classList.contains('time-select')) {
        e.preventDefault();
        const step = e.target.id.includes('Hours') ? 1 : 5;
        changeTimeValue(e.target, e.deltaY < 0 ? step : -step);
    }
}

function changeTimeValue(select, delta) {
    const options = Array.from(select.options);
    const currentIndex = select.selectedIndex;
    let newIndex = currentIndex + delta;

    // Ограничиваем индекс в пределах доступных options
    newIndex = Math.max(1, Math.min(newIndex, options.length - 1)); // Пропускаем первый пустой option

    select.selectedIndex = newIndex;
    select.dispatchEvent(new Event('change'));
}

function setNow(type) {
    const now = new Date();
    const hours = now.getHours().toString().padStart(2, '0');
    const minutes = Math.round(now.getMinutes() / 5) * 5;
    const roundedMinutes = minutes.toString().padStart(2, '0');

    $(`${type}Hours`).value = hours;
    $(`${type}Minutes`).value = roundedMinutes;
}

function addTime(type, minutesToAdd) {
    const hours = parseInt($(`${type}Hours`).value) || 0;
    const minutes = parseInt($(`${type}Minutes`).value) || 0;

    let totalMinutes = hours * 60 + minutes + minutesToAdd;

    // Обрабатываем переход через полночь
    if (totalMinutes < 0) totalMinutes += 24 * 60;
    totalMinutes = totalMinutes % (24 * 60);

    const newHours = Math.floor(totalMinutes / 60);
    const newMinutes = Math.round((totalMinutes % 60) / 5) * 5;

    $(`${type}Hours`).value = newHours.toString().padStart(2, '0');
    $(`${type}Minutes`).value = newMinutes.toString().padStart(2, '0');
}

function getTimeValue(type) {
    const hours = $(`${type}Hours`).value;
    const minutes = $(`${type}Minutes`).value;

    if (!hours || !minutes) return null;

    // Создаем полную дату с временем
    const date = new Date($("dateInput").value);
    date.setHours(parseInt(hours), parseInt(minutes), 0, 0);

    return date.toISOString().slice(0, 16);
}

// ---- Validation ----
function requireSelectedEmployees() {
    const box = $("performerChips") || $("employeesChips");
    return box && box.querySelectorAll(".chip.selected").length > 0;
}

function validateEntry(entry) {
    const errors = [];

    if (!entry.date) errors.push("Дата смены обязательна");
    if (!entry.shift) errors.push("Смена обязательна");
    if (!entry.team) errors.push("Бригада обязательна");
    if (!requireSelectedEmployees()) errors.push("Выберите хотя бы одного сотрудника");
    if (!entry.workType) errors.push("Тип работы обязателен");
    if (!entry.start || !entry.end) errors.push("Время начала и конца обязательно");

    if (entry.start && entry.end) {
        const ms = (new Date(entry.end) - new Date(entry.start));
        if (ms < 5 * 60000) errors.push("Минимальная длительность 5 минут");
    }

    if ((entry.note || "").trim().length < 3) errors.push("Описание минимум 3 символа");

    if (entry.mode === "equipment") {
        if (!entry.workshop) errors.push("Цех обязателен");
        if (!entry.equipmentType) errors.push("Тип оборудования обязателен");
    }

    return errors;
}

function showValidationErrors(errors) {
    const errorList = errors.map((error, index) => `${index + 1}. ${error}`).join('\n');

    const dialog = document.createElement('div');
    dialog.className = 'error-dialog';
    dialog.innerHTML = `
        <h3>Ошибки заполнения</h3>
        <div class="error-content">
            <p>Исправьте следующие ошибки:</p>
            <pre>${errorList}</pre>
        </div>
        <button onclick="this.closest('.error-dialog').remove()">Понятно</button>
    `;

    document.body.appendChild(dialog);
}

// ---- Build Entry ----
function getSelectedChips(containerId) {
    const el = $(containerId);
    if (!el) return [];
    return Array.from(el.querySelectorAll(".chip.selected")).map(x => x.textContent);
}

function selectedEmployees() {
    const box = $("performerChips");
    if (box) return selectedPerformers();
    
    const el = $("employeesChips");
    if (!el) return [];
    return Array.from(el.querySelectorAll(".chip.selected")).map(x => x.textContent);
}

function buildEntryFromForm() {
    const mode = $("modeInput").value;
    const entry = {
        id: editingId || Date.now().toString(),
        date: $("dateInput").value || todayIso(),
        shift: $("shiftInput").value === "day" ? "Дневная" : "Ночная",
        shiftKey: $("shiftInput").value,
        team: $("teamInput").value,
        employees: selectedEmployees(),
        workType: $("workTypeInput").value,
        note: $("noteInput").value.trim(),
        start: getTimeValue('start'),
        end: getTimeValue('end'),
        status: "Завершенная",
        mode
    };

    if (mode === "equipment") {
        const ws = $("workshopSelect").value;
        const eq = $("equipmentSelect").value;
        const numbers = getSelectedChips("numberChips");
        const parts = getSelectedChips("partChips");
        const zones = getSelectedChips("zoneChips");
        const devices = getSelectedChips("deviceChips");
        const eqs = [];

        if (numbers.length === 0) {
            eqs.push({ workshop: ws, type: eq, number: null, part: parts[0] || null, zones, devices });
        } else {
            numbers.forEach(n => eqs.push({ workshop: ws, type: eq, number: n, part: parts[0] || null, zones, devices }));
        }

        entry.equipments = eqs;
        const eq1 = eqs[0] || {};
        entry.workshop = eq1.workshop || "";
        entry.equipmentType = eq1.type || "";
        entry.equipment = (eq1.type || "") + (eq1.number ? ` №${eq1.number}` : "") + (eq1.part ? ` (${eq1.part})` : "");
    } else {
        entry.equipments = [];
        entry.workshop = "";
        entry.equipmentType = "";
        entry.equipment = "Общая работа";
    }

    entry.minutes = Math.max(0, Math.round((new Date(entry.end) - new Date(entry.start)) / 60000));
    entry.duration = entry.minutes;

    return entry;
}

function submitForm() {
    if (editingId) return updateEntryFromForm();
    return addEntry();
}

function addEntry() {
    const entry = buildEntryFromForm();
    const errors = validateEntry(entry);

    if (errors.length > 0) {
        showValidationErrors(errors);
        return;
    }

    entries.push(entry);
    persistEntries();
    renderEntries();
    resetForm();
    syncToSheet("add", entry);
    showToast("Сохранено", "success");
    logAudit("add", entry.id);
}

function startEdit(id) {
    const e = entries.find(x => x.id === id);
    if (!e) return;

    editingId = e.id;
    $("formTitle").textContent = "Редактирование заявки";

    $("dateInput").value = e.date;
    $("shiftInput").value = e.shift === "Дневная" ? "day" : "night";
    autoTeam();
    $("teamInput").value = e.team;
    updateEmployeesChips();

    const set = new Set(e.employees || []);
    Array.from($("employeesChips").children).forEach(ch => {
        ch.classList.toggle("selected", set.has(ch.textContent));
    });

    $("workTypeInput").value = e.workType;
    $("noteInput").value = e.note || "";
    updateCharCount();

    $("modeInput").value = (e.mode === "equipment" || (e.equipments && e.equipments.length)) ? "equipment" : "general";
    onModeChange();

    if (e.equipments && e.equipments.length) {
        const eq1 = e.equipments[0];
        $("workshopSelect").value = eq1.workshop;
        onWorkshopChange();
        $("equipmentSelect").value = eq1.type;
        onEquipmentChange();
    }

    $("startHours").value = e.start ? e.start.slice(11, 13) : "";
    $("startMinutes").value = e.start ? e.start.slice(14, 16) : "";
    $("endHours").value = e.end ? e.end.slice(11, 13) : "";
    $("endMinutes").value = e.end ? e.end.slice(14, 16) : "";

    window.scrollTo({ top: 0, behavior: "smooth" });
}

function updateEntryFromForm() {
    const entry = buildEntryFromForm();
    const errors = validateEntry(entry);

    if (errors.length > 0) {
        showValidationErrors(errors);
        return;
    }

    const idx = entries.findIndex(x => x.id === editingId);
    if (idx !== -1) {
        entries[idx] = entry;
        persistEntries();
        renderEntries();
        syncToSheet("update", entry);
        showToast("Обновлено", "success");
        logAudit("update", entry.id);
    }
    resetForm();
}

function resetForm() {
    editingId = null;
    $("formTitle").textContent = "Новая заявка";
    $("noteInput").value = "";
    updateCharCount();
    
    $("startHours").value = "";
    $("startMinutes").value = "";
    $("endHours").value = "";
    $("endMinutes").value = "";

    ["numberChips", "partChips", "zoneChips", "deviceChips"].forEach(id => {
        const el = $(id);
        if (!el) return;
        Array.from(el.children).forEach(ch => ch.classList.remove("selected"));
    });
}

function cloneLast() {
    const last = entries[entries.length - 1];
    if (!last) {
        alert("Нет последней заявки");
        return;
    }

    const copy = JSON.parse(JSON.stringify(last));
    copy.id = Date.now().toString();
    copy.start = "";
    copy.end = "";
    copy.minutes = 0;
    copy.duration = 0;

    entries.push(copy);
    persistEntries();
    renderEntries();
    syncToSheet("add", copy);
    showToast("Сохранено (копия)", "success");
    logAudit("add", copy.id);
}

function removeEntry(id) {
    confirmDialog('Удалить заявку?').then(ok => {
        if (!ok) return;

        const idx = entries.findIndex(e => e.id === id);
        if (idx === -1) return;

        const removed = entries.splice(idx, 1)[0];
        persistEntries();
        renderEntries();

        if (removed && removed.id) syncToSheet("delete", removed.id);
        showToast('Заявка удалена', "success");
        logAudit("delete", id);
    });
}

function persistEntries() {
    localStorage.setItem("entries", JSON.stringify(entries));
}

// ---- View mode ----
function setViewMode(mode) {
    viewMode = mode;
    localStorage.setItem("viewMode", mode);
    renderEntries();
    
    $("btnCards").classList.toggle("active", mode === 'cards');
    $("btnTable").classList.toggle("active", mode === 'table');
}

function renderEntries() {
    const box = $("entries");
    if (!box) return;
    
    box.innerHTML = "";
    box.className = "entries " + (viewMode === 'table' ? 'table' : 'cards');

    const list = entries.filter(e => {
        if (filters.date && e.date !== filters.date) return false;
        if (filters.shift && (filters.shift === "day" ? e.shift !== "Дневная" : e.shift !== "Ночная")) return false;
        return true;
    });

    if (!list.length) {
        box.innerHTML = "<div class='small'>Пока пусто</div>";
        return;
    }

    if (viewMode === 'cards') {
        list.forEach((e, i) => {
            const card = document.createElement("div");
            card.className = "card";

            const eqText = (e.equipments || []).map(x => {
                const num = x.number ? ` №${x.number}` : "";
                const part = x.part ? ` (${x.part})` : "";
                const zones = x.zones?.length ? `, Зоны: ${x.zones.join(",")}` : "";
                const devs = x.devices?.length ? `, Приборы: ${x.devices.join(",")}` : "";
                return `${x.workshop || "—"} — ${x.type || "Общая"}${num}${part}${zones}${devs}`;
            }).join("; ");

            card.innerHTML = `
                <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
                    <div><b>${i + 1}.</b> ${e.date} • ${e.shift} • Бригада ${e.team}</div>
                    <div class="actions">
                        <button onclick="startEdit('${e.id}')">✏️</button>
                        <button onclick="removeEntry('${e.id}')">🗑</button>
                    </div>
                </div>
                <div class="small">ID: ${e.id}</div>
                <div class="small">Сотрудники: ${e.employees.join(", ") || "—"}</div>
                <div class="small">${safeTime(e.start)} → ${safeTime(e.end)} (${Math.floor((e.minutes || 0) / 60)}ч ${(e.minutes || 0) % 60}м)</div>
                <div>${eqText || (e.workType + " (общая)")}</div>
                <div class="small">${e.workType} • ${e.note || ""}</div>
            `;

            box.appendChild(card);
        });
    } else {
        const table = document.createElement("table");
        table.className = "table";
        table.innerHTML = `
            <tr>
                <th>#</th><th>ID</th><th>Сотр.</th><th>Дата</th><th>Нач</th><th>Кон</th><th>Мин</th>
                <th>Цех</th><th>Об-ние</th><th>Тип</th><th>Смена</th><th>Бриг.</th><th>Опис.</th><th></th>
            </tr>
        `;

        list.forEach((e, i) => {
            const eq1 = (e.equipments && e.equipments[0]) || {};
            const tr = document.createElement("tr");
            
            tr.innerHTML = `
                <td>${i + 1}</td>
                <td>${e.id}</td>
                <td>${e.employees.join(", ")}</td>
                <td>${e.date}</td>
                <td>${safeTime(e.start)}</td>
                <td>${safeTime(e.end)}</td>
                <td>${e.minutes || 0}</td>
                <td>${eq1.workshop || "—"}</td>
                <td>${eq1.type ? (eq1.type + (eq1.number ? " №" + eq1.number : "") + (eq1.part ? " (" + eq1.part + ")" : "")) : "Общая"}</td>
                <td>${e.workType}</td>
                <td>${e.shift}</td>
                <td>${e.team}</td>
                <td>${e.note || ""}</td>
                <td>
                    <button onclick="startEdit('${e.id}')">✏️</button>
                    <button onclick="removeEntry('${e.id}')">🗑</button>
                </td>
            `;

            table.appendChild(tr);
        });

        box.appendChild(table);
    }
}

// ---- Filters ----
function applyFilters() {
    filters.date = $("filterDate").value;
    filters.shift = $("filterShift").value;
    renderEntries();
}

function clearFilters() {
    $("filterDate").value = "";
    $("filterShift").value = "";
    filters = { date: "", shift: "" };
    renderEntries();
}

// ---- UI helpers ----
let _confirmResolver = null;

function confirmDialog(text) {
    const o = document.getElementById('confirmOverlay');
    document.getElementById('confirmText').textContent = text || 'Вы уверены?';
    o.classList.remove('hidden');
    
    return new Promise(res => {
        _confirmResolver = res;
    });
}

function confirmYes() {
    document.getElementById('confirmOverlay').classList.add('hidden');
    _confirmResolver && _confirmResolver(true);
    _confirmResolver = null;
}

function confirmNo() {
    document.getElementById('confirmOverlay').classList.add('hidden');
    _confirmResolver && _confirmResolver(false);
    _confirmResolver = null;
}

function showToast(message, type = "info") {
    const toast = document.getElementById('toast');
    const existingToasts = document.querySelectorAll('.toast-item');

    if (existingToasts.length > 3) {
        existingToasts[0].remove();
    }

    const toastItem = document.createElement('div');
    toastItem.className = `toast-item toast-${type}`;
    toastItem.innerHTML = `
        <span class="toast-icon">${getToastIcon(type)}</span>
        <span class="toast-message">${message}</span>
        <button class="toast-close" onclick="this.parentElement.remove()">×</button>
    `;

    toast.appendChild(toastItem);

    setTimeout(() => {
        if (toastItem.parentElement) {
            toastItem.style.opacity = '0';
            setTimeout(() => toastItem.remove(), 300);
        }
    }, 3000);
}

function getToastIcon(type) {
    const icons = {
        info: '💡',
        success: '✅',
        warning: '⚠️',
        error: '❌'
    };
    return icons[type] || '💡';
}

function openExportMenu() {
    document.getElementById('exportSheet').classList.remove('hidden');
}

function closeExportMenu() {
    document.getElementById('exportSheet').classList.add('hidden');
}

// ---- Audit ----
function logAudit(action, id) {
    audit.push({ ts: Date.now(), action, id });
    if (audit.length > 5000) audit.shift();
    localStorage.setItem("audit", JSON.stringify(audit));
}

// ---- Sync with Google Sheets ----
const DEFAULT_SYNC_URL = "https://script.google.com/macros/s/AKfycbzXrJDYkuQGpgNF68bOOhXVgtGj0XZokLhsa_ZDK0WiddOqdk7RsQSP_J0Wl0iRUOch/exec";
const SYNC_URL = localStorage.getItem('SYNC_URL') || DEFAULT_SYNC_URL;

async function syncToSheet(action, data) {
    if (!navigator.onLine) {
        const pendingChanges = JSON.parse(localStorage.getItem('pendingSync') || '[]');
        pendingChanges.push({ action, data, timestamp: Date.now() });
        localStorage.setItem('pendingSync', JSON.stringify(pendingChanges));
        return;
    }

    try {
        const body = { action };
        if (action === "add" || action === "update") body.entry = data;
        else if (action === "delete") body.id = data;

        const res = await fetch(SYNC_URL, {
            method: "POST",
            body: JSON.stringify(body),
            headers: { "Content-Type": "application/json" }
        });

        if (!res.ok) throw new Error('Ошибка сервера');

        const text = await res.text();
        console.log("Sheet sync:", text);

    } catch (error) {
        console.error("Sync error:", error);
        const pendingChanges = JSON.parse(localStorage.getItem('pendingSync') || '[]');
        pendingChanges.push({ action, data, timestamp: Date.now(), error: error.message });
        localStorage.setItem('pendingSync', JSON.stringify(pendingChanges));
        throw error;
    }
}

async function importFromSheet() {
    const date = $("filterDate").value || $("dateInput").value;
    const shift = $("filterShift").value;
    const team = $("teamInput").value;
    const body = { action: "fetch", date, shift, team };

    try {
        const res = await fetch(SYNC_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });

        const data = await res.json();
        if (!Array.isArray(data)) throw new Error("Некорректный ответ сервера");

        let imported = 0;
        data.forEach(e => {
            if (!e.id) return;
            const idx = entries.findIndex(x => x.id === e.id);
            if (idx === -1) entries.push(e);
            else entries[idx] = e;
            imported++;
        });

        persistEntries();
        renderEntries();
        showToast("Импортировано: " + imported, "success");

    } catch (e) {
        console.warn(e);
        alert("Импорт недоступен. Обнови Apps Script для поддержки действия 'fetch'.");
    }
}

// ---- Network Monitor ----
function initNetworkMonitor() {
    let isOnline = navigator.onLine;
    let pendingSync = false;

    function updateStatus() {
        const status = document.getElementById('syncStatus');
        const online = navigator.onLine;

        if (online !== isOnline) {
            isOnline = online;
            showToast(online ? '✓ Онлайн' : '⚠ Офлайн', online ? 'success' : 'warning');
        }

        if (online) {
            status.querySelector('.status-online').style.display = 'block';
            status.querySelector('.status-offline').style.display = 'none';

            if (pendingSync) {
                status.querySelector('.status-syncing').style.display = 'block';
                syncPendingChanges().finally(() => {
                    status.querySelector('.status-syncing').style.display = 'none';
                    pendingSync = false;
                });
            }
        } else {
            status.querySelector('.status-online').style.display = 'none';
            status.querySelector('.status-offline').style.display = 'block';
            status.querySelector('.status-syncing').style.display = 'none';
            pendingSync = true;
        }
    }

    window.addEventListener('online', updateStatus);
    window.addEventListener('offline', updateStatus);
    setInterval(updateStatus, 30000);
    updateStatus();
}

async function syncPendingChanges() {
    try {
        const pendingChanges = JSON.parse(localStorage.getItem('pendingSync') || '[]');
        if (pendingChanges.length === 0) return;

        showToast('Синхронизация изменений...', 'info');

        for (const change of pendingChanges) {
            await syncToSheet(change.action, change.data);
        }

        localStorage.removeItem('pendingSync');
        showToast('Синхронизация завершена', 'success');

    } catch (error) {
        console.error('Ошибка синхронизации:', error);
        showToast('Ошибка синхронизации', 'error');
    }
}

// ---- PWA functionality ----
function initPWA() {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('service-worker.js', { updateViaCache: 'none' })
            .then(registration => {
                registration.addEventListener('updatefound', () => {
                    const newWorker = registration.installing;
                    newWorker.addEventListener('statechange', () => {
                        if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                            showUpdateAvailable();
                        }
                    });
                });
            })
            .catch(error => {
                console.log('SW registration failed: ', error);
            });
    }

    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        window.deferredPrompt = e;
        showInstallPrompt();
    });
}

function showUpdateAvailable() {
    const updateDialog = document.createElement('div');
    updateDialog.className = 'update-dialog';
    updateDialog.innerHTML = `
        <div class="update-content">
            <h3>Доступно обновление</h3>
            <p>Перезагрузите приложение для применения обновлений</p>
            <div class="update-actions">
                <button onclick="location.reload()">🔄 Перезагрузить</button>
                <button onclick="this.closest('.update-dialog').remove()">Позже</button>
            </div>
        </div>
    `;
    document.body.appendChild(updateDialog);
}

function showInstallPrompt() {
    const installBtn = document.createElement('button');
    installBtn.className = 'install-prompt';
    installBtn.innerHTML = '📱 Установить приложение';
    installBtn.onclick = async () => {
        const prompt = window.deferredPrompt;
        if (!prompt) return;

        prompt.prompt();
        const result = await prompt.userChoice;
        window.deferredPrompt = null;
        installBtn.remove();
    };

    document.body.appendChild(installBtn);
}

// ---- Hotkeys ----
function initHotkeys() {
    document.addEventListener('keydown', handleHotkeys);
}

function handleHotkeys(e) {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) {
        return;
    }

    const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
    const ctrlKey = isMac ? e.metaKey : e.ctrlKey;

    if (ctrlKey && e.key === 's') {
        e.preventDefault();
        submitForm();
        return;
    }

    if (ctrlKey && e.key === 'n') {
        e.preventDefault();
        resetForm();
        return;
    }

    if (ctrlKey && e.key === 'd') {
        e.preventDefault();
        cloneLast();
        return;
    }

    if (e.key === 'Escape') {
        closeAllDialogs();
        return;
    }

    if (ctrlKey && e.key >= '1' && e.key <= '3') {
        e.preventDefault();
        const tabs = ['journal', 'dicts', 'report'];
        openTab(tabs[parseInt(e.key) - 1]);
        return;
    }
}

function closeAllDialogs() {
    const confirmDialog = document.getElementById('confirmOverlay');
    if (confirmDialog && !confirmDialog.classList.contains('hidden')) {
        confirmNo();
        return;
    }

    document.querySelectorAll('.error-dialog').forEach(dialog => {
        dialog.remove();
    });

    document.querySelectorAll('.update-dialog').forEach(dialog => {
        dialog.remove();
    });

    const exportSheet = document.getElementById('exportSheet');
    if (exportSheet && !exportSheet.classList.contains('hidden')) {
        closeExportMenu();
    }
}

// ---- Lazy Loading ----
function initLazyLoading() {
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                const target = entry.target;
                if (target.dataset.src) {
                    target.src = target.dataset.src;
                    observer.unobserve(target);
                }
            }
        });
    }, { threshold: 0.1 });

    document.querySelectorAll('img[data-src]').forEach(img => {
        observer.observe(img);
    });
}

// ---- Theme ----
function toggleTheme() {
    const root = document.documentElement;
    root.classList.toggle("light");
    const mode = root.classList.contains("light") ? "light" : "dark";
    localStorage.setItem("theme", mode);
    
    const btn = $("themeBtn");
    if (btn) btn.textContent = mode === "light" ? "🌙 Тема" : "☀️ Тема";
}

// ---- Load schedule overrides ----
async function loadScheduleOverrides() {
    try {
        const raw = await fetch('schedule-overrides.json?v=1').then(r => r.json());
        scheduleOverrides = raw || {};
    } catch (e) {
        scheduleOverrides = {};
    }
}

// ---- Initialize ----
(function restoreTheme() {
    if (localStorage.getItem("theme") === "light") {
        document.documentElement.classList.add("light");
    }
})();

// Запускаем приложение
if (currentPage === 'journal') {
    bootstrap();
}