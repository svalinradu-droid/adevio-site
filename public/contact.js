(() => {
  const links = document.querySelectorAll('a[href="mailto:contact@adevio.ro"]')
  if (!links.length) return
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-labelledby','contact-title')
  dialog.style.cssText = 'border:0;border-radius:20px;padding:24px;width:min(440px,90vw);box-sizing:border-box;color:#242429;background:white;margin:auto'
  dialog.innerHTML = `<form style="display:grid;gap:14px">
    <h2 id="contact-title">Scrie-ne</h2>
    <label>Nume (opțional)<input name="nume" autocomplete="name" maxlength="80"></label>
    <label>E-mail pentru răspuns<input name="email" type="email" autocomplete="email" maxlength="120" required></label>
    <label>Mesaj<textarea name="mesaj" maxlength="3000" rows="5" required></textarea></label>
    <input hidden name="web" tabindex="-1" autocomplete="off">
    <small>Folosim datele pentru a răspunde mesajului. <a href="/confidentialitate" target="_blank" rel="noopener">Confidențialitate</a></small>
    <div role="status"></div>
    <div><button type="submit" style="background:#a43b25;color:white">Trimite</button>
    <button type="button">Închide</button></div></form>`
  document.body.append(dialog)
  const form = dialog.querySelector('form')
  for (const field of form.querySelectorAll('label>*'))
    field.style.cssText='display:block;width:100%;box-sizing:border-box;font:inherit;padding:9px;border:1px solid #aaa;border-radius:8px'
  const [send,close] = form.querySelectorAll('button')
  for (const button of [send,close])
    button.style.cssText+=';border:none;border-radius:9px;padding:12px 20px;font:inherit;cursor:pointer'
  const status = form.querySelector('[role=status]')
  close.onclick = () => dialog.close()
  links.forEach(link => link.addEventListener('click', event => {
    event.preventDefault()
    if (!send.disabled) status.textContent=''
    dialog.showModal()
  }))
  form.onsubmit = async event => {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(form))
    if (!data.mesaj.trim()) { status.textContent='Completează mesajul.'; return }
    send.disabled=true
    status.textContent='Se trimite…'
    try {
      const response = await fetch('/api/feedback',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,sursa:'contact'})})
      if (response.status===429) { status.textContent='Ai atins limita de mesaje pentru azi.'; return }
      if (!response.ok || !(await response.json()).ok) throw Error()
      form.reset()
      status.textContent='Mulțumim! Am primit mesajul.'
    } catch { status.textContent='Trimiterea a eșuat. Încearcă din nou sau scrie la contact@adevio.ro.' }
    finally { send.disabled=false }
  }
})()
