-- The door of the engine in the page: every call goes to `rules.api` unchanged, and `bodies` is answered here.
--
-- The search needs the text of every rule. The Rust hub asks its running host for one rule after the other
-- (crates/rules-hub/src/bodies.rs); in the page each question looks at the size and time of every file of the vault
-- first, which for a vault of 900 rules is more than a minute. The view behind the documents holds all texts already,
-- so they are handed over at once. As in the Rust hub a body is the title and the text under it.
--
-- `bodies` is not a method of `rules-export/1`: the page asks for it itself, no route passes it on.

-- luacheck: read globals vim

local api = require("rules.api")
local contract = require("rules.contract")

local M = {}

function M.call(method, request, opts)
  if method ~= "bodies" then
    return api.call(method, request, opts)
  end
  ---@type table|nil
  local view = contract.view(opts)
  if not view then
    -- the engine's own refusal, with its code and its words
    return api.call("snapshot", nil, opts)
  end
  local items = {}
  for _, rule in ipairs(view.rules) do
    items[#items + 1] = { id = rule.id, body = rule.title .. "\n" .. view.full[rule.id].text }
  end
  return vim.json.encode({ kind = "rules.bodies", rev = view.rev, items = items })
end

return M
