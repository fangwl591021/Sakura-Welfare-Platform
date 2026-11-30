export const installActivityAudiencePicker = String.raw`function installActivityAudiencePicker(form) {
  const el = id => document.getElementById(id);
  const mode = el("activityAudienceRestricted"), panel = el("activityAudiencePeople");
  const existingNotice = el("activityAudienceReadOnly");
  const checks = [...form.querySelectorAll("input[name=audience_scope]")];
  const search = el("activityAudienceSearch"), factory = el("activityAudienceFactory");
  const department = el("activityAudienceDepartment"), list = el("activityAudienceList");
  const counter = el("activityAudienceCount"), selectedOnly = el("activityAudienceSelected");
  const bulk = el("activityAudienceSelectAll"), loading = el("activityAudienceStatus");
  const retry = el("activityAudienceRetry");
  let permitted = false, selected = new Set(), rows = null, pending = false;

  function option(value, name) { return new Option(name || value, value); }
  function departmentName(row) { return [row.departmentCode, row.departmentName].filter(Boolean).join(" "); }
  function updateDepartments() {
    const prev = department.value;
    const names = [...new Set((rows || []).filter(row => !factory.value || row.factory === factory.value)
      .map(departmentName).filter(Boolean))].sort();
    department.replaceChildren(option("", "全部部門"), ...names.map(name => option(name)));
    if (names.includes(prev)) department.value = prev;
  }
  function render() {
    mode.closest("label").hidden = !permitted;
    panel.hidden = !mode.checked || !permitted;
    existingNotice.hidden = !mode.checked || permitted;
    checks.filter(check => check !== mode).forEach(check => { check.disabled = mode.checked && !permitted; });
    if (panel.hidden) return;
    counter.textContent = "已選 " + selected.size + " 人";
    if (!rows) return;
    const term = search.value.trim().toLocaleLowerCase();
    const current = rows.filter(row => (!factory.value || row.factory === factory.value) &&
      (!department.value || departmentName(row) === department.value) &&
      (!term || [row.name, row.employeeNo].some(value => value.toLocaleLowerCase().includes(term))));
    if (selectedOnly.checked) {
      const present = new Map(rows.map(row => [row.employeeNo, row]));
      const chosen = [...selected].map(code => present.get(code) || { employeeNo: code, name: "目前名冊查無此工號", statusLabel: "待確認" });
      draw(chosen);
    } else {
      draw(current);
    }
    bulk.disabled = selectedOnly.checked || !current.length;
    bulk.textContent = "全選篩選結果（" + current.length + " 人）";
    bulk.onclick = () => {
      current.forEach(row => selected.add(row.employeeNo));
      render();
    };
  }
  function draw(visible) {
    if (!visible.length) {
      list.textContent = "沒有符合條件的人員。";
      return;
    }
    list.replaceChildren(...visible.map(row => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      const text = document.createElement("span");
      input.type = "checkbox";
      input.checked = selected.has(row.employeeNo);
      input.onchange = () => {
        if (input.checked) selected.add(row.employeeNo);
        else selected.delete(row.employeeNo);
        counter.textContent = "已選 " + selected.size + " 人";
        if (selectedOnly.checked && !input.checked) {
          label.remove();
          if (!selected.size) list.textContent = "沒有已選人員。";
        }
      };
      text.textContent = [row.name, row.employeeNo, row.factory, departmentName(row), row.statusLabel].filter(Boolean).join("・");
      label.append(input, text);
      return label;
    }));
  }
  async function load() {
    if (rows || pending || !mode.checked || !permitted) return;
    pending = true;
    loading.textContent = "正在讀取員工名冊…";
    retry.hidden = true;
    try {
      const result = await window.api("/admin-api/employee-roster", { cache: "no-store" });
      rows = result.rows.filter(row => row.employeeNo);
      const names = [...new Set(rows.map(row => row.factory).filter(Boolean))].sort();
      factory.replaceChildren(option("", "全部廠別"), ...names.map(name => option(name)));
      updateDepartments();
      loading.textContent = "";
      render();
    } catch {
      loading.textContent = "員工名冊暫時無法讀取。";
      retry.hidden = false;
    } finally { pending = false; }
  }
  checks.forEach(check => check.addEventListener("change", () => {
    if (check.checked) {
      if (check === mode) checks.filter(other => other !== mode).forEach(other => { other.checked = false; });
      else mode.checked = false;
    }
    render();
    load();
  }));
  factory.onchange = () => { updateDepartments(); render(); };
  department.onchange = render;
  search.oninput = render;
  search.onkeydown = event => { if (event.key === "Enter") event.preventDefault(); };
  selectedOnly.onchange = render;
  retry.onclick = load;
  return {
    configure(canManage) { permitted = canManage === true; render(); },
    fill(scope) {
      selected = new Set(Array.isArray(scope?.employee_nos) ? scope.employee_nos : []);
      search.value = factory.value = "";
      updateDepartments();
      selectedOnly.checked = false;
      render();
      load();
    },
    append(data) {
      if (!data.audience_scope.length) throw new Error("請選擇活動的可見對象。");
      if (!mode.checked || !permitted) return;
      if (!selected.size) throw new Error("請至少勾選一位限定對象。");
      data.restricted_employee_nos = [...selected];
    }
  };
}`;
