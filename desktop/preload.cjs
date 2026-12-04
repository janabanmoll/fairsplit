const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('fairsplitApp', {
  platform: 'windows',
});
