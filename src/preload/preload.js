'use strict';
// The only bridge between the window and the rest of the app.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const CHANNELS = [
  'vault:state', 'vault:checkPassword', 'vault:chooseDir', 'vault:create', 'vault:unlock', 'vault:reset', 'vault:lock', 'vault:changePassword', 'vault:renewRecovery', 'vault:saveRecovery', 'vault:verify',
  'restore:find', 'restore:run',
  'docs:list', 'docs:snippets', 'docs:get', 'docs:text', 'docs:similar', 'docs:activity', 'docs:update', 'docs:link', 'docs:unlink', 'docs:trash', 'docs:restore', 'docs:purge', 'docs:emptyTrash',
  'docs:reread', 'docs:applyRules', 'docs:print', 'docs:openExternal', 'docs:newVersion', 'docs:useVersion', 'docs:combine', 'external:save',
  'view:open', 'view:words', 'import:pick', 'import:paths', 'import:clipboard',
  'names:list', 'names:add', 'names:rename', 'names:remove', 'types:words', 'folders:list', 'folders:add', 'folders:rename', 'folders:move', 'folders:remove',
  'searches:list', 'searches:save', 'searches:remove', 'rules:list', 'rules:save', 'rules:remove', 'stats', 'report',
  'watch:list', 'watch:add', 'watch:after', 'watch:remove', 'export:docs', 'export:csv', 'export:all', 'backup:chooseDir', 'backup:run',
  'settings:get', 'settings:set', 'activity:list', 'activity:verify', 'clipboard:write', 'app:verify', 'app:openText',
  'vault:suggestPassword', 'clipboard:writeSecret', 'edit:run', 'hello:state', 'hello:on', 'hello:off', 'hello:unlock',
  'protect:set', 'protect:keep', 'vault:startOver', 'vault:toRestore', 'vault:autoUnlock', 'storage:pickRoot', 'storage:get', 'storage:set', 'storage:example', 'docs:showInFolder', 'types:code', 'i18n:get', 'i18n:set', 'intro:get', 'intro:hide', 'key:get', 'key:set', 'key:linked', 'plus:get', 'plus:site',
];
const EVENTS = ['changed', 'progress', 'import', 'external', 'backup', 'full', 'key'];

contextBridge.exposeInMainWorld('docubot', {
  call: (channel, ...args) => (CHANNELS.includes(channel) ? ipcRenderer.invoke(channel, ...args) : Promise.reject(new Error('unknown request'))),
  pathForFile: (file) => webUtils.getPathForFile(file),
  on: (event, fn) => {
    if (!EVENTS.includes(event)) return;
    ipcRenderer.on(event, (_e, payload) => fn(payload));
  },
});
