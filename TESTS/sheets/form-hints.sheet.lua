-- The hint popup of the form fields in the real page (task rules-desktop/abnahme-hover-hinweise-an-den-eingabefeldern-
-- der-rules-app). ui/src/formHints.test.ts checks that every field carries `data-hint`; this sheet checks that the
-- popup of appkit-ui/tooltip really shows it, on the hub of the run (.testing.lua, app "hub": the debug binary and the
-- real engine on a copy of the fixture vault). One field of each form: NewRule, RuleEditor, Rules (filter, search,
-- intent), Sources, ViewsView and Waivers. For each, in English and light: hovering it, reaching it with Tab
-- (Shift+Tab, Tab: the popup shows for a field only when the keyboard moved the focus there) and tapping it (a click
-- whose pointerType is touch) shows the popup with the field's own text, inside the window and not cut off. In German
-- and dark the hover is checked again and every popup is photographed for the judgement of its looks.
--   testing sheets step rules-desktop.form-hints --headed
-- The popup shows the hint of the element around `sel` that carries it, whole and inside the window.
local function shows(sel)
  return "(() => { const f = document.querySelector('"
    .. sel
    .. "'); const h = f && f.closest('[data-hint]');"
    .. " const t = document.getElementById('hint-tip'); if (!h || !t || t.hidden) return false;"
    .. " const r = t.getBoundingClientRect();"
    .. " return t.textContent.includes(h.dataset.hint) && r.width > 0 && r.left >= 0 && r.top >= 0"
    .. " && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1"
    .. " && t.scrollWidth <= t.clientWidth + 1 && t.scrollHeight <= t.clientHeight + 1; })()"
end

local HIDDEN = "document.getElementById('hint-tip').hidden"

-- Away from every hint: the focus off the field, the pointer on the connection state of the bar (it has none), and a
-- tap there too: a popup a tap opened goes with a tap somewhere else, not with the mouse. In a modal dialog (`sel` in
-- it) the bar is out of reach.
local function away(steps, sel)
  local in_dialog = sel:find("^dialog%[open%]") ~= nil
  -- in the dialog the pointer goes to its last button (Cancel, no hint), the tap to its heading (a tap on a button
  -- would press it)
  local point = in_dialog and "dialog[open] button:last-of-type" or "[data-status=connection]"
  local tap = in_dialog and "dialog[open] h2" or "[data-status=connection]"
  steps[#steps + 1] = { blur = true }
  steps[#steps + 1] = { hover = point }
  steps[#steps + 1] = {
    expect = "(document.querySelector('"
      .. tap
      .. "').dispatchEvent(new PointerEvent('click',"
      .. " { pointerType: 'touch', bubbles: true })), true)",
  }
  steps[#steps + 1] = { wait = HIDDEN, note = "no popup is open" }
end

-- Hover, Tab and tap on one field; `name` names it in the notes. `no_tap`: a tap on a MultiSelect button opens its
-- choice, and the button gives up its hint while the choice is open (appkit-ui/MultiSelect), so only hover and Tab.
local function all_three(steps, name, sel, _, no_tap)
  away(steps, sel)
  steps[#steps + 1] = { hover = sel }
  steps[#steps + 1] = { wait = shows(sel), note = name .. ": hover shows its hint" }
  away(steps, sel)
  steps[#steps + 1] = { focus = sel }
  steps[#steps + 1] = { press = "Shift+Tab" }
  steps[#steps + 1] = { press = "Tab" }
  steps[#steps + 1] = { wait = shows(sel), note = name .. ": Tab shows its hint" }
  away(steps, sel)
  if no_tap then
    return
  end
  steps[#steps + 1] = {
    expect = "(document.querySelector('"
      .. sel
      .. "').dispatchEvent(new PointerEvent('click',"
      .. " { pointerType: 'touch', bubbles: true })), true)",
  }
  steps[#steps + 1] = { wait = shows(sel), note = name .. ": a tap shows its hint" }
end

-- Hover only, and a picture of the popup.
local function looks(steps, name, sel, shot)
  away(steps, sel)
  steps[#steps + 1] = { hover = sel }
  steps[#steps + 1] = { wait = shows(sel), note = name .. ": hover shows its hint" }
  steps[#steps + 1] = { shot = shot }
end

-- Goes to a view: its area in the rail (Check for the sources and the waivers), then its tab.
local function view(steps, name)
  local first = (name == "sources" or name == "waivers") and "coverage" or "overview"
  steps[#steps + 1] = {
    expect = "((a) => (a && !a.hasAttribute('aria-current') && a.click(), true))"
      .. "([...document.querySelectorAll('nav a')].at("
      .. (first == "coverage" and "1" or "0")
      .. "))",
    note = "the area of " .. name,
  }
  local tab = "[role=tab][href*='view=" .. name .. "']"
  steps[#steps + 1] = { wait = 'document.querySelector("' .. tab .. '") !== null' }
  steps[#steps + 1] = { click = tab }
  steps[#steps + 1] = { wait = 'document.querySelector("' .. tab .. '").getAttribute("aria-selected") === "true"' }
end

-- One pass over the forms: `check` is all_three or looks.
local function pass(steps, check, tag)
  view(steps, "rules")
  check(steps, "Rules: the first filter (MultiSelect button)", "div.bar button[data-hint]", tag .. "-filter", true)
  check(steps, "Rules: search", "div.bar input[type=search]", tag .. "-search")
  steps[#steps + 1] = { expect = "(document.querySelector('details.intent').open = true, true)" }
  check(steps, "Rules: intent", "details.intent textarea", tag .. "-intent")

  steps[#steps + 1] = { click = "tr#rule-WR-01 button" }
  steps[#steps + 1] = {
    wait = "document.querySelector('[data-surface=aside] label[data-hint] select') !== null"
      .. " || [...document.querySelectorAll('[data-surface=aside] button')].some((b) => ['Edit', 'Bearbeiten']"
      .. ".includes(b.textContent.trim()))",
    timeout = 10000,
    note = "the rule is open and may be edited (its editor stays open from the pass before)",
  }
  steps[#steps + 1] = {
    expect = "((b) => (b && b.click(), true))([...document.querySelectorAll('[data-surface=aside] button')].find((b) =>"
      .. " ['Edit', 'Bearbeiten'].includes(b.textContent.trim())))",
    note = "open the editor of WR-01",
  }
  steps[#steps + 1] =
    { wait = "document.querySelector('[data-surface=aside] label[data-hint] select') !== null", timeout = 5000 }
  check(steps, "RuleEditor: severity", "[data-surface=aside] label[data-hint] select", tag .. "-editor")

  steps[#steps + 1] = { click = "button.new" }
  steps[#steps + 1] =
    { wait = "document.querySelector('dialog[open] label[data-hint] input') !== null", timeout = 5000 }
  check(steps, "NewRule: the first field", "dialog[open] label[data-hint] input", tag .. "-new-rule")
  steps[#steps + 1] = { expect = "(document.querySelector('dialog[open]').close(), true)", note = "close the new rule" }
  steps[#steps + 1] = { wait = "document.querySelector('dialog[open]') === null" }

  view(steps, "sources")
  check(steps, "Sources: name of a new rule set", "form label[data-hint] input[type=text]", tag .. "-sources")

  view(steps, "views")
  steps[#steps + 1] = { wait = "document.querySelector('details.new') !== null", note = "the view comes on demand" }
  steps[#steps + 1] = { expect = "(document.querySelector('details.new').open = true, true)" }
  steps[#steps + 1] = { wait = "document.querySelector('details.new label[data-hint] input') !== null" }
  check(steps, "ViewsView: title of a new view", "details.new label[data-hint] input", tag .. "-views")

  view(steps, "waivers")
  check(steps, "Waivers: the rule", "input[list=waiver-rules]", tag .. "-waivers")
end

-- The language as a person picks it: Options at the end of the rail, then the choice of the language; closed again, so that
-- the float covers no field.
local function lang(steps, code, item)
  steps[#steps + 1] = { click = "nav button[data-rail=options]", note = "open the options" }
  local find = "[...document.querySelectorAll('input[name=options-lang]')].find((m) => m.closest('label')"
    .. ".textContent.includes('"
    .. item
    .. "'))"
  steps[#steps + 1] = { wait = find .. " !== undefined", timeout = 5000, note = "the options offer " .. item }
  steps[#steps + 1] = { expect = "(" .. find .. ".click(), true)", note = "pick " .. item }
  steps[#steps + 1] = { wait = "document.documentElement.lang === '" .. code .. "'", timeout = 5000 }
  steps[#steps + 1] = { press = "Escape" }
  steps[#steps + 1] =
    { wait = "document.querySelector('input[name=options-lang]') === null", note = "the options are closed" }
end

local steps = {
  { scheme = "light" },
  { open = "${link}", note = "the pairing link the hub printed" },
  { wait = "document.querySelector('nav') !== null", timeout = 20000, note = "paired: the views are there" },
}
lang(steps, "en", "English")
pass(steps, all_three, "en-light")
steps[#steps + 1] = { scheme = "dark" }
lang(steps, "de", "Deutsch")
pass(steps, looks, "de-dark")

return {
  id = "rules-desktop.form-hints",
  title = "rules-desktop: every form shows its field hints on hover, Tab and tap",
  task = "rules-desktop/abnahme-hover-hinweise-an-den-eingabefeldern-der-rules-app",
  engine = "browser",
  app = "hub",
  -- one size: the pairing link of the app is good for one pairing, and the app runs once for all sizes
  sizes = { { cols = 1280, rows = 800 } },
  steps = steps,
  judge = {
    "Each popup in the shots (German, dark) is readable: enough contrast, the whole text, not cut at an edge",
    "Each popup stands next to its field and covers no other field",
  },
}
