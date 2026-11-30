/* =====================================================================
   全质开源质量平台 · 致谢
   两个入口共用同一份内容：
   - 页面底部小字右侧「致谢」→ 弹出小窗（推荐，不离开当前页）
   - 直接访问 #thanks → 整页版本
   ===================================================================== */
(function (global) {
  'use strict';

  const Pages = global.Pages = global.Pages || {};
  const UIx = global.UI;

  /** 致谢名单：姓名 + 说明（说明句尾统一用分号） */
  const RAW = [
    ['鞠峰', '提出了本平台的最早设想，此时鞠峰从清华经管院毕业已经 26 年了。'],
    ['郑伟', '曾担任吉利等企业高管，身体力行引领团队进行直播等网络推广活动。'],
    ['蔡建飞', '公司第一任技术副总，担任这个岗位的时候仅有 23 岁。'],
    ['喻世乔', '兢兢业业为公司和老师们制作图片、视频等各种文件。'],
    ['闫文超', '公司网络推广第一人，提出了非常多的好想法。'],
    ['陈印', '本平台的第一版基本上都是陈印同学完成的，这时还在重庆理工大学读人工智能的研究生。'],
    ['程佳彬', '认真修改了本平台的很多 BUG，并认真进行推广活动，这时候还是公司的实习生。'],
  ];

  /** 每人一句：去掉句末句号，改成分号 */
  const PEOPLE = RAW.map(([name, text]) => [name, text.replace(/[。.]+$/, '') + '；']);

  const TAIL = '当然，最应该感谢的是使用插件的用户，有了用户，产品才有生命力！';

  /** 弹窗版：小窗、小字、无编号 */
  function modalHtml() {
    const rows = PEOPLE.map(([name, text]) => `
      <div class="thanks-m-row">
        <span class="thanks-m-name">${UIx.esc(name)}</span>
        <span class="thanks-m-text">${UIx.esc(text)}</span>
      </div>`).join('');
    return `
      <div class="thanks-m-list">${rows}</div>
      <div class="thanks-m-tail">${UIx.esc(TAIL)}</div>
      <div class="thanks-m-contact">
        <img class="thanks-m-qr" src="img/thanks-qr.png" alt="联系我们二维码" />
        <div class="thanks-m-cap">联系我们</div>
      </div>`;
  }

  function pageCard() {
    const rows = PEOPLE.map(([name, text]) => `
      <div class="thanks-row">
        <div class="thanks-body"><div class="thanks-name">${UIx.esc(name)}</div><div class="thanks-text">${UIx.esc(text)}</div></div>
      </div>`).join('');
    return UIx.card('致谢', '', `<div class="thanks-list">${rows}</div>
      <div class="thanks-tail">${UIx.esc(TAIL)}</div>`);
  }

  function contactCard() {
    return UIx.card('联系我们', '扫码加微信 · 反馈问题、提需求、要资料', `
      <div class="thanks-contact">
        <img class="thanks-qr" src="img/thanks-qr.png" alt="联系我们二维码" />
        <div class="thanks-qr-cap">联系我们</div>
      </div>`);
  }

  global.Thanks = { people: PEOPLE, tail: TAIL, modalHtml };

  Pages.thanks = {
    title: '致谢',
    sub: '',
    async render() {
      return pageCard() + contactCard() + `<div class="footer-note">${UIx.brand()} · 致谢</div>`;
    },
  };
})(window);
