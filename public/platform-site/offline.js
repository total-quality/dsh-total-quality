'use strict'

// The captured styles position slides individually. Preserve the spacing and
// reuse the original arrow controls without loading the site's online runtime.
document.querySelectorAll('.ud__carousel').forEach(carousel => {
  const track = carousel.querySelector('.ud__carousel__track')
  if (!track) return
  const slides = [...track.children].filter(slide => slide.classList.contains('ud__carousel__slide'))
  const offsets = slides.map(slide => Number(slide.style.transform.match(/translate3d\((-?[\d.]+)px/)?.[1]))
  if (slides.length < 2 || !offsets.every(Number.isFinite)) return

  const step = offsets[1] - offsets[0]
  if (!step) return
  const controls = carousel.parentElement.matches('.solutions__carousel-wrapper, .logowalls__carousel-wrapper') ? carousel.parentElement : carousel
  let current = 0
  const indicators = [...carousel.querySelectorAll('.ud__carousel__indicator-item')]
  const initial = Math.max(0, indicators.findIndex(item => item.classList.contains('ud__carousel__indicator-item-active')))
  const indicatorClasses = indicators.map(item => item.className)

  function move(delta) {
    current += delta
    const period = slides.length * Math.abs(step)
    const first = Math.min(...offsets)
    slides.forEach((slide, index) => {
      const offset = ((offsets[index] - first - current * step) % period + period) % period + first
      slide.style.transform = `translate3d(${offset}px, 0px, 0px)`
    })
    const active = ((initial + current) % indicators.length + indicators.length) % indicators.length
    indicators.forEach((item, index) => {
      item.className = index === active ? indicatorClasses[initial] : indicatorClasses.find((_, j) => j !== initial) ?? indicatorClasses[initial]
    })
  }

  controls.querySelectorAll('.ud__carousel__prev-switcher, .solutions__nav-left button, .logowalls__nav-left button').forEach(button => {
    button.setAttribute('aria-label', '上一张')
    button.addEventListener('click', () => move(-1))
  })
  controls.querySelectorAll('.ud__carousel__next-switcher, .solutions__nav-right button, .logowalls__nav-right button').forEach(button => {
    button.setAttribute('aria-label', '下一张')
    button.addEventListener('click', () => move(1))
  })
  indicators.forEach((item, index) => item.addEventListener('click', () => {
    const position = ((initial + current) % indicators.length + indicators.length) % indicators.length
    move(index - position)
  }))
  let startX
  track.addEventListener('touchstart', event => { startX = event.changedTouches[0]?.clientX }, { passive: true })
  track.addEventListener('touchend', event => {
    const shift = event.changedTouches[0]?.clientX - startX
    if (Math.abs(shift) > 45) move(shift < 0 ? 1 : -1)
  }, { passive: true })
})

document.querySelector('.top-banner-container__close')?.addEventListener('click', event => {
  event.currentTarget.closest('[class*="top-banner-container"]').parentElement.hidden = true
})


const sectionTargets = ['.solutions', '.skus', '.section-3', '.supports']
const sectionTabs = [...document.querySelectorAll('.nav-bar__item')]
sectionTabs.forEach((tab, index) => {
  const target = document.querySelector(sectionTargets[index] || ':not(*)')
  if (!target) return
  const activate = () => {
    sectionTabs.forEach(item => item.classList.toggle('active', item === tab))
    target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }
  tab.tabIndex = 0
  tab.setAttribute('role', 'button')
  tab.addEventListener('click', activate)
  tab.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    activate()
  })
})

document.querySelectorAll('.industries').forEach(section => {
  const track = section.querySelector('.industries__pc-list')
  const cards = track ? [...track.querySelectorAll('.industries__pc-item')] : []
  if (cards.length < 2) return
  let selected = Math.max(0, cards.findIndex(card => card.classList.contains('active')))
  const initial = selected
  const base = Number(cards[0].style.transform.match(/translate3d\((-?[\d.]+)px/)?.[1]) || 0
  function select(index) {
    selected = (index + cards.length) % cards.length
    const step = cards[1].offsetLeft - cards[0].offsetLeft || 240
    cards.forEach((card, i) => {
      card.classList.toggle('active', selected === i)
      card.style.transform = `translate3d(${base - (selected - initial) * step}px, 0px, 0px)`
    })
  }
  section.querySelectorAll('button.industries__nav').forEach((button, index) => {
    button.setAttribute('aria-label', index ? '下一位' : '上一位')
    button.addEventListener('click', () => select(selected + (index ? 1 : -1)))
  })
  cards.forEach((card, index) => card.addEventListener('click', event => {
    if (!event.target.closest('a, button')) select(index)
  }))
})

const qipRail = document.getElementById('qip-scene-rail')
if (qipRail) {
  const prev = document.querySelector('.qip-scene-prev')
  const next = document.querySelector('.qip-scene-next')
  const update = () => {
    prev.disabled = qipRail.scrollLeft <= 2
    next.disabled = qipRail.scrollWidth - qipRail.clientWidth - qipRail.scrollLeft <= 2
  }
  const move = direction => {
    const step = qipRail.children[1].offsetLeft - qipRail.children[0].offsetLeft
    qipRail.scrollBy({ left: direction * step, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }
  prev.addEventListener('click', () => move(-1))
  next.addEventListener('click', () => move(1))
  qipRail.addEventListener('scroll', update, { passive: true })
  qipRail.addEventListener('keydown', event => {
    if (event.target !== qipRail || !['ArrowLeft','ArrowRight'].includes(event.key)) return
    event.preventDefault()
    move(event.key === 'ArrowRight' ? 1 : -1)
  })
  new ResizeObserver(update).observe(qipRail)
  update()
}

document.querySelectorAll('.qip-contact-open').forEach(button => {
  const dialog = document.getElementById(button.getAttribute('aria-controls'))
  if (!dialog) return
  button.addEventListener('click', () => {
    if (!dialog.open) dialog.showModal()
  })
})
document.querySelectorAll('.qip-contact-dialog, .qip-install-dialog').forEach(dialog => {
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return
    const rect = dialog.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close()
  })
})

const qipAdvisorForm = document.getElementById('qip-advisor-form')
if (qipAdvisorForm) {
  const result = document.getElementById('qip-advisor-result')
  const download = result.querySelector('.qip-advisor-download')
  const fields = [
    ['fullName', '姓名'],
    ['phone', '手机号'],
    ['company', '企业名称'],
    ['companySize', '公司规模'],
    ['role', '职位']
  ]
  let draft = ''
  const clearDraft = () => {
    draft = ''
    result.hidden = true
  }
  qipAdvisorForm.addEventListener('input', event => {
    event.target.setCustomValidity?.('')
    clearDraft()
  })
  qipAdvisorForm.addEventListener('submit', event => {
    event.preventDefault()
    for (const name of ['fullName', 'company']) {
      const input = qipAdvisorForm.elements.namedItem(name)
      input.setCustomValidity(input.value.trim() ? '' : '请填写此项')
    }
    if (!qipAdvisorForm.reportValidity()) return
    const data = new FormData(qipAdvisorForm)
    const rows = fields.map(([name, label]) => {
      const value = data.get(name).trim()
      return label + '：' + (name === 'phone' ? '+86 ' : '') + value
    })
    draft = ['全质开源质量平台顾问预约单', '', ...rows].join('\n')
    result.hidden = false
    download.focus()
  })
  download.addEventListener('click', () => {
    if (!draft) return
    const url = URL.createObjectURL(new Blob([draft], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = '全质顾问预约单.txt'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  qipAdvisorForm.closest('dialog').addEventListener('close', () => {
    qipAdvisorForm.reset()
    for (const name of ['fullName', 'company']) qipAdvisorForm.elements.namedItem(name).setCustomValidity('')
    clearDraft()
  })
}

const qipGuideDialog = document.querySelector('.qip-guide-dialog')
if (qipGuideDialog) {
  const { categories, articles } = qipModuleGuides
  const query = qipGuideDialog.querySelector('.qip-guide-query')
  const group = qipGuideDialog.querySelector('.qip-guide-group')
  const mobile = qipGuideDialog.querySelector('.qip-guide-mobile')
  const list = qipGuideDialog.querySelector('.qip-guide-results')
  const content = qipGuideDialog.querySelector('.qip-guide-content')
  let active = 'start'
  let displayed
  group.replaceChildren(...categories.map(([id, label]) => new Option(label, id)))

  const buttons = new Map(articles.map(article => {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = article.title
    const arrow = document.createElement('span')
    arrow.setAttribute('aria-hidden', 'true')
    arrow.textContent = '›'
    button.append(arrow)
    button.addEventListener('click', () => render(article.id))
    list.append(button)
    return [article.id, button]
  }))

  function render(preferred = active) {
    const words = query.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
    const matches = articles.filter(article =>
      (group.value === 'all' || article.group === group.value) &&
      words.every(word => article.search.toLocaleLowerCase().includes(word)))
    const selected = matches.find(article => article.id === preferred) ?? matches[0]
    active = selected?.id
    const visible = new Set(matches.map(article => article.id))
    for (const [id, button] of buttons) {
      button.hidden = !visible.has(id)
      if (id === active) button.setAttribute('aria-current', 'true')
      else button.removeAttribute('aria-current')
    }
    mobile.replaceChildren(...matches.map(article => new Option(article.title, article.id)))
    if (active) mobile.value = active
    mobile.disabled = !selected
    if (displayed === active) return
    displayed = active
    if (selected) content.innerHTML = selected.html
    else {
      const empty = document.createElement('p')
      empty.setAttribute('role', 'status')
      empty.textContent = '没有匹配的指南。试试「手册」「来料」或「小质」。'
      content.replaceChildren(empty)
    }
    content.scrollTop = 0
  }

  query.addEventListener('input', () => render())
  group.addEventListener('change', () => { list.scrollTop = 0; render() })
  mobile.addEventListener('change', () => render(mobile.value))
  document.querySelectorAll('.qip-install-open, [data-qip-guide]').forEach(trigger => {
    trigger.addEventListener('click', event => {
      event.preventDefault()
      query.value = ''
      group.value = 'all'
      render(trigger.dataset.qipGuide || 'start')
      if (!qipGuideDialog.open) qipGuideDialog.showModal()
      list.scrollTop = 0
      buttons.get(active)?.scrollIntoView({ block: 'nearest' })
    })
  })
}
