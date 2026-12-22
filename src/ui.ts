import { createElement, X, type IconNode } from 'lucide'
import { drawAvatar } from './avatar'
import type { Avatar, Presence } from './types'

export const $ = <T extends HTMLElement = HTMLElement>(
  selector: string,
  root: ParentNode = document,
) => root.querySelector<T>(selector)!
export const ui = $('#ui'),
  panel = $('#panel'),
  popup = $('#popup')
export const presenceNames = { ok: '話しかけてOK', focus: '集中中', away: '離席' }
export const brand =
  '<span class="brand"><img width="34" height="34" alt="" src="/office.svg">pixel-office</span>'
export function icon(node: IconNode, size = 21) {
  return createElement(node, {
    width: size,
    height: size,
    'stroke-width': 2.4,
    'aria-hidden': 'true',
  }).outerHTML
}
export function escape(text: string) {
  const node = document.createElement('span')
  node.textContent = text
  return node.innerHTML.replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}
export function portrait(avatar: Avatar) {
  const pose = drawAvatar(avatar, 0, 0)
  const icon = document.createElement('canvas')
  icon.width = icon.height = 96
  const ctx = icon.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  const size = pose.height / 2
  ctx.drawImage(pose, (pose.width - size) / 2, 0, size, size, 0, 0, 96, 96)
  return '<span class="portrait"><img alt="" src="' + icon.toDataURL() + '"></span>'
}
export function badge(presence: Presence) {
  return (
    '<span class="badge"><span class="status ' +
    presence +
    '"></span>' +
    presenceNames[presence] +
    '</span>'
  )
}
export function action(id: string, label: string, body: string, style = 'key') {
  return `<button type="button" class="${style}" data-action="${id}" aria-label="${label}" title="${label}">${body}</button>`
}
export function tip(message: string) {
  const notice = $('#notice')
  notice.textContent = message
  clearTimeout(tipTimer)
  tipTimer = window.setTimeout(() => (notice.textContent = ''), 4000)
}
let tipTimer = 0
export function closePopup() {
  popup.innerHTML = ''
  popup.className = ''
}
let returnFocus: HTMLElement | undefined
export function closePanel() {
  panel.hidden = true
  panel.replaceChildren()
  panel.removeAttribute('data-page')
  panel.removeAttribute('aria-modal')
  document.body.classList.remove('has-panel')
  $('#app').inert = false
  closePopup()
  const target = returnFocus
  returnFocus = undefined
  if (target?.isConnected) target.focus({ preventScroll: true })
}
export function openPanel(
  page: string,
  title: string,
  body: string,
  modal = false,
  required = false,
) {
  const trigger = document.activeElement
  closePanel()
  if (modal && trigger instanceof HTMLElement && trigger.isConnected) returnFocus = trigger
  panel.hidden = false
  panel.dataset.page = page
  panel.className = 'surface ' + (modal ? 'modal' : 'drawer')
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-label', title)
  panel.setAttribute('aria-modal', String(modal))
  panel.innerHTML = `<header><h2></h2>${required ? '' : action('close', '閉じる', icon(X), 'bare')}</header><section>${body}</section>`
  $('h2', panel).textContent = title
  if (modal) {
    document.body.classList.add('has-panel')
    $('#app').inert = true
    const first =
      panel.querySelector<HTMLElement>(
        'section [data-action="close"], section input, section button',
      ) ?? panel.querySelector<HTMLElement>('button')
    first?.focus({ preventScroll: true })
  }
}
let account: { id: string; expired: () => void } | undefined
export function bindAccount(id: string, expired: () => void) {
  account = { id, expired }
}
export async function api<T>(
  url: string,
  method = 'GET',
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const active = url === 'session' ? undefined : account
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (active) headers.set('X-Pixel-Account', active.id)
  const deadline = signal ?? AbortSignal.timeout(12000)
  try {
    const response = await fetch('/api/' + url, {
      method,
      headers,
      signal: deadline,
      body: data ? JSON.stringify(data) : undefined,
    })
    if (!response.ok) {
      if (response.status === 401 && active && active === account) active.expired()
      const result = await response.json().catch(() => null)
      throw new Error(result?.error || '処理できませんでした。もう一度お試しください。')
    }
    return response.status === 204 ? (null as T) : await response.json()
  } catch (err) {
    if (!signal && deadline.aborted)
      throw new Error('応答がありません。接続と保存内容を確認して、もう一度お試しください。')
    throw err
  }
}
export function video(stream: MediaStream, cls = '') {
  const el = document.createElement('video')
  el.autoplay = true
  el.playsInline = true
  el.muted = true
  el.className = cls
  el.srcObject = stream
  return el
}
