() => {
  const secretField = /(?:^|[^a-z])(?:pass(?:word|code|phrase|wd)|username|credentials?|secrets?|(?:api|access|private|signing)[ _-]*key|(?:auth|bearer|access|refresh)[ _-]*token|otp|one[ _-]*time[ _-]*(?:code|password)|verification[ _-]*code|ssn|social[ _-]*security|cc[ _-]*(?:number|csc|exp)|card[ _-]*(?:number|security[ _-]*code)|cv[cv]|routing[ _-]*number|bank[ _-]*account)(?:$|[^a-z])/i;
  const secretValue = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:sk_live_|sk_test_|sk-proj-|ghp_|github_pat_|xox[baprs]-)[\w-]{10,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/;
  const controls = "a,button,input,select,textarea,svg,script,style,[role=button],[contenteditable]";
  const selector = "textarea,input";
  const types = new Set(["text", "search"]);
  const key = value => value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim()
    .replace(/\s*\*$/, "").replace(/\s*\?$/, "").trim();

  function visible(node) {
    return node.isConnected && !node.closest('[hidden],[inert],[aria-hidden="true"]')
      && Array.from(node.getClientRects()).some(rect => rect.width && rect.height)
      && node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  }

  function text(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches(controls)) return "";
    const style = getComputedStyle(node);
    if (node.matches('[hidden],[inert],[aria-hidden="true"]') || style.display === "none"
        || style.visibility !== "visible" || style.opacity === "0") return "";
    return Array.from(node.childNodes, text).join("");
  }

  function inspect(field) {
    const multiline = field.localName === "textarea";
    if (!multiline && !types.has(field.type)) return null;
    if (!field.form || !visible(field)) return null;

    const labels = Array.from(field.labels ?? []).filter(visible);
    if (labels.length !== 1 || labels[0].control !== field) return null;
    const [labelNode] = labels;
    const label = text(labelNode).normalize("NFC").replace(/\s+/g, " ").trim();
    if (!key(label)) return null;
    const hints = [label, field.id, field.name, field.autocomplete, field.placeholder,
      field.getAttribute("aria-label") ?? "", field.title, field.inputMode];
    if (hints.some(hint => secretField.test(hint.normalize("NFKC"))) ||
        field.getAttribute("aria-labelledby") || field.form.querySelector("input[type=password]")) return null;

    let reason = "";
    if (field.matches(":disabled") || field.closest('[aria-disabled="true"]')) reason = "disabled";
    else if (field.readOnly || field.getAttribute("aria-readonly") === "true") reason = "read-only";
    else if (field.value !== "") reason = "occupied";
    return { field, labelNode, form: field.form, label, multiline, maxLength: field.maxLength, reason };
  }

  function records() {
    const found = Array.from(document.querySelectorAll(selector), inspect).filter(Boolean);
    const counts = new Map();
    for (const item of found) {
      const labelKey = key(item.label);
      counts.set(labelKey, (counts.get(labelKey) ?? 0) + 1);
    }
    return found.map(item => counts.get(key(item.label)) > 1 ? { ...item, reason: "ambiguous label" } : item);
  }

  const baseline = records();
  return {
    scan() {
      return baseline.map(({ label, multiline, maxLength, reason }, index) =>
        ({ index, label, multiline, maxLength, reason, eligible: reason === "" }));
    },
    write(expected, value, expires, url) {
      const original = baseline[expected.index];
      if (!original || original.reason || location.href !== url || secretValue.test(value)) return false;
      const current = records().find(item => item.field === original.field);
      if (!current || current.reason || current.form !== original.form || current.labelNode !== original.labelNode
          || current.label !== expected.label || current.multiline !== expected.multiline
          || current.maxLength !== expected.maxLength) return false;
      if (!current.multiline && /[\r\n]/.test(value)) return false;
      if (current.maxLength >= 0 && value.length > current.maxLength) return false;
      if (expires) {
        const end = Date.parse(expires) + (expires.length === 10 ? 86_400_000 : 0);
        if (!Number.isFinite(end) || Date.now() >= end) return false;
      }
      const { field } = current;
      field.value = value;
      return field.isConnected && field.value === value && location.href === url;
    },
  };
}
