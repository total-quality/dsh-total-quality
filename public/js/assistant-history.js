(function (global) {
  'use strict';
  const base = '/qip-real-workbench/api/chats';
  const {esc,modal,closeModal,toast,dt} = global.UI;
  const API = global.API;
  const url = (id) => base + '/' + encodeURIComponent(id);

  async function latest(scope) {
    const list = await API.get(base,scope);
    const row = list.rows?.find((item) => item.editable !== false);
    if (!row) return null;
    return (await API.get(url(row.id),scope)).row || null;
  }

  async function open(scope, onLoad, onDelete) {
    try {
      const list = await API.get(base,scope);
      const rows = list.rows || [];
      modal({
        title:'历史对话',
        body: rows.length ? '<ul class="assistant-history-list">' + rows.map((row) =>
          '<li><div><button type="button" class="btn btn-sm" data-history-open="'+esc(row.id)+'">'+esc(row.title)+'</button><small>'+
          esc(dt(row.updatedAt) + (row.shared ? ' · 工作区共享' : row.legacy ? ' · 旧版历史' : ''))+'</small></div><div>'+
          (row.canShare ? '<button type="button" class="btn btn-sm" data-history-share="'+esc(row.id)+'">'+(row.shared ? '取消共享' : '分享给工作区')+'</button>' : '')+
          (row.editable !== false ? '<button type="button" class="btn btn-sm" data-history-delete="'+esc(row.id)+'">删除</button>' : '')+
          '</div></li>').join('') + '</ul>' : '<p>暂无历史对话。</p>',
        footer:'<button type="button" class="btn" data-act="__closeModal">关闭</button>',
        onMount(panel) {
          panel.addEventListener('click',async (event) => {
            const control = event.target.closest('[data-history-open],[data-history-share],[data-history-delete]');
            if (!control || control.disabled) return;
            const {historyOpen,historyShare,historyDelete} = control.dataset;
            control.disabled = true;
            try {
              if (historyOpen) {
                const {row} = await API.get(url(historyOpen),scope);
                if (!row) throw new Error('会话无法加载');
                closeModal();
                await onLoad(row);
              } else if (historyDelete) {
                if (!global.confirm('确定删除这段对话？')) return;
                const result = await API.del(url(historyDelete)+'?'+new URLSearchParams(scope));
                if (!result.ok) throw new Error(result.error || '删除失败');
                await onDelete(historyDelete);
                closeModal();
                await open(scope,onLoad,onDelete);
              } else {
                const row = rows.find((item) => item.id === historyShare);
                if (!row.shared && !global.confirm('共享后，本工作区的已登录员工可阅读这段对话。确定共享？')) return;
                await API.put(url(historyShare)+'/sharing',{shared:!row.shared});
                closeModal();
                await open(scope,onLoad,onDelete);
              }
            } catch (error) { toast(error.message,'err'); }
            finally { control.disabled = false; }
          });
        },
      });
    } catch (error) { toast(error.message,'err'); }
  }
  global.AssistantHistory = {latest,open};
})(window);
