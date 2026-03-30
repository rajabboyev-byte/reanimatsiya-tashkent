import { useEffect, useMemo, useState } from 'react'
import jsPDF from 'jspdf'

const API = 'http://localhost:4000/api'
const TOKEN_KEY = 'rt-auth-token'

const money = (value) => `${Number(value || 0).toLocaleString('ru-RU')} so'm`

export default function App() {
  const [token, setToken] = useState(localStorage.getItem(TOKEN_KEY) || '')
  const [user, setUser] = useState(null)
  const [patients, setPatients] = useState([])
  const [stock, setStock] = useState([])
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [loginForm, setLoginForm] = useState({ login: 'admin', password: 'admin123' })
  const [form, setForm] = useState({ fullName: '', phone: '', admitDate: '', dischargeDate: '', status: 'Oddiy', debt: '', diagnosis: '', notes: '' })
  const [assignForm, setAssignForm] = useState({ patientId: '', stockId: '', qty: 1 })
  const [serviceForm, setServiceForm] = useState({ patientId: '', serviceName: '', amount: '' })
  const [paymentForm, setPaymentForm] = useState({ patientId: '', paidAmount: '' })

  function authFetch(url, options = {}) {
    return fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {}),
      },
    })
  }

  async function loadSession() {
    if (!token) return
    try {
      const meRes = await authFetch(`${API}/me`, { headers: {} })
      if (!meRes.ok) {
        logout(false)
        return
      }
      const meData = await meRes.json()
      setUser(meData.user)
    } catch {
      setError('Serverga ulanib bo‘lmadi.')
    }
  }

  async function loadData() {
    if (!token) return
    try {
      const [patientsRes, stockRes] = await Promise.all([
        authFetch(`${API}/patients`, { headers: {} }),
        authFetch(`${API}/stock`, { headers: {} })
      ])

      if (patientsRes.status === 401 || stockRes.status === 401) {
        logout(false)
        return
      }

      const patientsData = await patientsRes.json()
      const stockData = await stockRes.json()
      setPatients(patientsData)
      setStock(stockData)

      const firstPatientId = patientsData[0]?.id || ''
      setAssignForm((prev) => ({ patientId: prev.patientId || firstPatientId, stockId: prev.stockId || stockData[0]?.id || '', qty: prev.qty || 1 }))
      setServiceForm((prev) => ({ ...prev, patientId: prev.patientId || firstPatientId }))
      setPaymentForm((prev) => ({ ...prev, patientId: prev.patientId || firstPatientId }))
    } catch {
      setError('Serverga ulanib bo‘lmadi. Avval serverni ishga tushiring.')
    }
  }

  useEffect(() => { loadSession() }, [token])
  useEffect(() => { if (user) loadData() }, [user])

  const stats = useMemo(() => ({
    total: patients.length,
    vip: patients.filter((p) => p.status === 'VIP').length,
    debtors: patients.filter((p) => Number(p.debt) > 0 || p.status === 'Qarzdor').length,
    active: patients.filter((p) => !p.dischargeDate).length,
  }), [patients])

  const selectedStock = useMemo(() => stock.find((item) => item.id === Number(assignForm.stockId)), [stock, assignForm.stockId])
  const selectedPatient = useMemo(() => patients.find((item) => item.id === Number(assignForm.patientId)), [patients, assignForm.patientId])
  const receiptPatient = useMemo(() => patients.find((item) => item.id === Number(serviceForm.patientId || paymentForm.patientId || assignForm.patientId)), [patients, serviceForm.patientId, paymentForm.patientId, assignForm.patientId])
  const remainingStock = selectedStock ? selectedStock.count - (Number(assignForm.qty) || 0) : 0

  function onChange(e) { setForm({ ...form, [e.target.name]: e.target.value }) }
  function onLoginChange(e) { setLoginForm({ ...loginForm, [e.target.name]: e.target.value }) }
  function onAssignChange(e) { setAssignForm({ ...assignForm, [e.target.name]: e.target.value }) }
  function onServiceChange(e) { setServiceForm({ ...serviceForm, [e.target.name]: e.target.value }) }
  function onPaymentChange(e) { setPaymentForm({ ...paymentForm, [e.target.name]: e.target.value }) }

  async function login(e) {
    e.preventDefault()
    setError('')
    setMessage('')
    setLoading(true)
    try {
      const res = await fetch(`${API}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(loginForm),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.message || 'Login xatosi')
        return
      }
      localStorage.setItem(TOKEN_KEY, data.token)
      setToken(data.token)
      setUser(data.user)
      setMessage('Tizimga muvaffaqiyatli kirildi')
    } catch {
      setError('Serverga ulanib bo‘lmadi')
    } finally {
      setLoading(false)
    }
  }

  async function logout(showMessage = true) {
    try { if (token) await authFetch(`${API}/logout`, { method: 'POST', headers: {} }) } catch {}
    localStorage.removeItem(TOKEN_KEY)
    setToken('')
    setUser(null)
    setPatients([])
    setStock([])
    if (showMessage) setMessage('Tizimdan chiqildi')
  }

  async function addPatient(e) {
    e.preventDefault()
    setMessage('')
    setError('')
    const res = await authFetch(`${API}/patients`, { method: 'POST', body: JSON.stringify(form) })
    const data = await res.json()
    if (!res.ok) return setError(data.message || 'Xatolik yuz berdi')
    setMessage('Bemor muvaffaqiyatli saqlandi')
    setForm({ fullName: '', phone: '', admitDate: '', dischargeDate: '', status: 'Oddiy', debt: '', diagnosis: '', notes: '' })
    loadData()
  }

  async function deletePatient(id) {
    if (user?.role !== 'admin') return setError('O‘chirish faqat Super Admin uchun')
    if (!confirm('Rostdan o‘chirasizmi?')) return
    const res = await authFetch(`${API}/patients/${id}`, { method: 'DELETE', headers: {} })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return setError(data.message || 'O‘chirishda xatolik')
    setMessage('Bemor o‘chirildi')
    loadData()
  }

  async function assignMedicine(e) {
    e.preventDefault()
    setMessage('')
    setError('')
    const res = await authFetch(`${API}/assign-medicine`, { method: 'POST', body: JSON.stringify(assignForm) })
    const data = await res.json()
    if (!res.ok) return setError(data.message || 'Dori biriktirishda xatolik')
    setMessage(data.message || 'Dori biriktirildi')
    await loadData()
  }

  async function addService(e) {
    e.preventDefault()
    setMessage('')
    setError('')
    const res = await authFetch(`${API}/patient-services`, { method: 'POST', body: JSON.stringify(serviceForm) })
    const data = await res.json()
    if (!res.ok) return setError(data.message || 'Xizmat qo‘shishda xatolik')
    setMessage('Xizmat chekga qo‘shildi')
    setServiceForm((prev) => ({ ...prev, serviceName: '', amount: '' }))
    await loadData()
  }

  async function addPayment(e) {
    e.preventDefault()
    setMessage('')
    setError('')
    const res = await authFetch(`${API}/patient-payment`, { method: 'POST', body: JSON.stringify(paymentForm) })
    const data = await res.json()
    if (!res.ok) return setError(data.message || 'To‘lovni saqlashda xatolik')
    setMessage('To‘lov saqlandi')
    setPaymentForm((prev) => ({ ...prev, paidAmount: '' }))
    await loadData()
  }

  function downloadPdfReceipt(patient) {
    if (!patient) return
    const doc = new jsPDF()
    const receiptNumber = `RT-${patient.id}-${new Date().toISOString().slice(0, 10)}`
    let y = 20

    doc.setFontSize(20)
    doc.text('Reanimatsiya Tashkent', 14, y)
    y += 10
    doc.setFontSize(12)
    doc.text(`Chek raqami: ${receiptNumber}`, 14, y)
    y += 8
    doc.text(`Bemor: ${patient.fullName}`, 14, y)
    y += 8
    doc.text(`Telefon: ${patient.phone || '-'}`, 14, y)
    y += 8
    doc.text(`Kelgan sana: ${patient.admitDate || '-'}`, 14, y)
    y += 12

    doc.setFontSize(13)
    doc.text('Xizmatlar:', 14, y)
    y += 8
    doc.setFontSize(11)

    ;(patient.services || []).forEach((item, index) => {
      doc.text(`${index + 1}. ${item.serviceName} - ${money(item.amount)}`, 16, y)
      y += 7
      if (y > 260) {
        doc.addPage()
        y = 20
      }
    })

    y += 4
    doc.setFontSize(12)
    doc.text(`Jami: ${money(patient.servicesTotal)}`, 14, y)
    y += 8
    doc.text(`To'langan: ${money(patient.paid)}`, 14, y)
    y += 8
    doc.text(`Qoldiq: ${money(patient.debt)}`, 14, y)
    y += 14
    doc.setFontSize(10)
    doc.text('Chek avtomatik ravishda tizim tomonidan yaratildi.', 14, y)

    doc.save(`reanimatsiya-chek-${patient.fullName.replace(/\s+/g, '-').toLowerCase()}.pdf`)
  }

  if (!user) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <h1>Reanimatsiya Tashkent</h1>
          <p className="small">Login + sklad + chek + PDF systema</p>
          {message && <div className="notice">{message}</div>}
          {error && <div className="notice error">{error}</div>}
          <form onSubmit={login}>
            <div style={{ marginTop: 12 }}>
              <label className="label">Login</label>
              <input className="input" name="login" value={loginForm.login} onChange={onLoginChange} placeholder="Login" />
            </div>
            <div style={{ marginTop: 12 }}>
              <label className="label">Parol</label>
              <input className="input" type="password" name="password" value={loginForm.password} onChange={onLoginChange} placeholder="Parol" />
            </div>
            <div style={{ marginTop: 16 }}><button className="button" disabled={loading}>{loading ? 'Kirilmoqda...' : 'Tizimga kirish'}</button></div>
          </form>
          <div className="demo-box">
            <h3>Demo loginlar</h3>
            <div className="demo-row"><strong>Super Admin:</strong> admin / admin123</div>
            <div className="demo-row"><strong>Ish yurituvchi:</strong> operator / operator123</div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="container">
      <div className="header">
        <div>
          <h1>Reanimatsiya Tashkent</h1>
          <div className="small">Frontend + backend + login + sklad + chek/PDF</div>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <div className="badge">{user.fullName} ({user.role === 'admin' ? 'Super Admin' : 'Ish yurituvchi'})</div>
          <button className="button secondary slim" onClick={logout}>Chiqish</button>
        </div>
      </div>

      {message && <div className="notice">{message}</div>}
      {error && <div className="notice error">{error}</div>}

      <div className="grid grid-3">
        <div className="card"><div className="small">Jami bemorlar</div><h2>{stats.total}</h2></div>
        <div className="card"><div className="small">Hozir yotganlar</div><h2>{stats.active}</h2></div>
        <div className="card"><div className="small">Qarzdor/VIP</div><h2>{stats.debtors} / {stats.vip}</h2></div>
      </div>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <div className="card">
          <h2>Yangi bemor qo‘shish</h2>
          <form onSubmit={addPatient}>
            <div className="row" style={{ marginTop: 16 }}>
              <input className="input" name="fullName" value={form.fullName} onChange={onChange} placeholder="Ism familiyasi" />
              <input className="input" name="phone" value={form.phone} onChange={onChange} placeholder="Telefon" />
              <input className="input" type="date" name="admitDate" value={form.admitDate} onChange={onChange} />
              <input className="input" type="date" name="dischargeDate" value={form.dischargeDate} onChange={onChange} />
              <select className="select" name="status" value={form.status} onChange={onChange}><option>Oddiy</option><option>VIP</option><option>Qarzdor</option></select>
              <input className="input" name="debt" value={form.debt} onChange={onChange} placeholder="Qarzdorlik" />
            </div>
            <div style={{ marginTop: 12 }}><input className="input" name="diagnosis" value={form.diagnosis} onChange={onChange} placeholder="Tashxis" /></div>
            <div style={{ marginTop: 12 }}><textarea className="input" rows="4" name="notes" value={form.notes} onChange={onChange} placeholder="Izoh"></textarea></div>
            <div style={{ marginTop: 16 }}><button className="button">Bemorni saqlash</button></div>
          </form>
        </div>

        <div className="card">
          <h2>Dori skladi</h2>
          <table className="table" style={{ marginTop: 12 }}>
            <thead><tr><th>Dori</th><th>Soni</th><th>Birlik</th></tr></thead>
            <tbody>{stock.map((item) => <tr key={item.id}><td>{item.name}</td><td>{item.count}</td><td>{item.unit}</td></tr>)}</tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <div className="card">
          <h2>Bemorga dori biriktirish</h2>
          <form onSubmit={assignMedicine}>
            <div className="row" style={{ marginTop: 16 }}>
              <select className="select" name="patientId" value={assignForm.patientId} onChange={onAssignChange}><option value="">Bemorni tanlang</option>{patients.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select>
              <select className="select" name="stockId" value={assignForm.stockId} onChange={onAssignChange}><option value="">Dorini tanlang</option>{stock.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
              <input className="input" type="number" min="1" name="qty" value={assignForm.qty} onChange={onAssignChange} placeholder="Miqdor" />
            </div>
            <div className="grid grid-3" style={{ marginTop: 16 }}>
              <div className="soft-box"><div className="small">Omborda bor</div><strong>{selectedStock ? `${selectedStock.count} ${selectedStock.unit}` : '—'}</strong></div>
              <div className="soft-box"><div className="small">Biriktiriladi</div><strong>{Number(assignForm.qty) || 0} {selectedStock?.unit || ''}</strong></div>
              <div className="soft-box"><div className="small">Qoladi</div><strong className={remainingStock < 0 ? 'danger-text' : ''}>{selectedStock ? `${remainingStock} ${selectedStock.unit}` : '—'}</strong></div>
            </div>
            <div style={{ marginTop: 16 }}><button className="button">Dorini biriktirish</button></div>
          </form>
        </div>

        <div className="card">
          <h2>Chek va to‘lov moduli</h2>
          <p className="small">Xizmat qo‘shing, to‘lov kiriting va PDF chek oling.</p>
          <form onSubmit={addService}>
            <div className="row" style={{ marginTop: 14 }}>
              <select className="select" name="patientId" value={serviceForm.patientId} onChange={onServiceChange}><option value="">Bemorni tanlang</option>{patients.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select>
              <input className="input" name="serviceName" value={serviceForm.serviceName} onChange={onServiceChange} placeholder="Xizmat nomi" />
              <input className="input" type="number" name="amount" value={serviceForm.amount} onChange={onServiceChange} placeholder="Summa" />
            </div>
            <div style={{ marginTop: 12 }}><button className="button">Xizmat qo‘shish</button></div>
          </form>

          <form onSubmit={addPayment} style={{ marginTop: 16 }}>
            <div className="row">
              <select className="select" name="patientId" value={paymentForm.patientId} onChange={onPaymentChange}><option value="">Bemorni tanlang</option>{patients.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select>
              <input className="input" type="number" name="paidAmount" value={paymentForm.paidAmount} onChange={onPaymentChange} placeholder="To'lov summasi" />
            </div>
            <div style={{ marginTop: 12 }}><button className="button secondary">To‘lovni saqlash</button></div>
          </form>

          <div className="soft-box" style={{ marginTop: 16 }}>
            <div className="small">Tanlangan bemor</div>
            <strong>{receiptPatient?.fullName || 'Tanlanmagan'}</strong>
            <div className="small" style={{ marginTop: 10 }}>Jami: {money(receiptPatient?.servicesTotal)}</div>
            <div className="small">To'langan: {money(receiptPatient?.paid)}</div>
            <div className="small">Qoldiq: {money(receiptPatient?.debt)}</div>
            <button className="button" style={{ marginTop: 12 }} type="button" onClick={() => downloadPdfReceipt(receiptPatient)} disabled={!receiptPatient}>PDF chek yuklab olish</button>
          </div>
        </div>
      </div>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <div className="card">
          <h2>Xizmatlar tarixi</h2>
          {!receiptPatient?.services?.length ? <div className="empty-box" style={{ marginTop: 16 }}>Bu bemorga hali xizmat qo‘shilmagan.</div> : (
            <table className="table" style={{ marginTop: 12 }}>
              <thead><tr><th>Xizmat</th><th>Summa</th></tr></thead>
              <tbody>{receiptPatient.services.map((item) => <tr key={item.id}><td>{item.serviceName}</td><td>{money(item.amount)}</td></tr>)}</tbody>
            </table>
          )}
        </div>
        <div className="card">
          <h2>Dori berish tarixi</h2>
          {!selectedPatient?.medicines?.length ? <div className="empty-box" style={{ marginTop: 16 }}>Bu bemorga hali dori biriktirilmagan.</div> : (
            <table className="table" style={{ marginTop: 12 }}>
              <thead><tr><th>Dori</th><th>Miqdor</th><th>Oldin</th><th>Keyin</th></tr></thead>
              <tbody>{selectedPatient.medicines.map((item) => <tr key={item.id}><td>{item.medicine}</td><td>-{item.qty} {item.unit}</td><td>{item.before}</td><td>{item.after}</td></tr>)}</tbody>
            </table>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h2>Bemorlar ro‘yxati</h2>
        <table className="table" style={{ marginTop: 12 }}>
          <thead><tr><th>Ism</th><th>Kelgan</th><th>Status</th><th>Chek jami</th><th>To'langan</th><th>Qoldiq</th><th>Amal</th></tr></thead>
          <tbody>
            {patients.map((patient) => (
              <tr key={patient.id}>
                <td><strong>{patient.fullName}</strong><div className="small">{patient.phone || 'Telefon yo‘q'}</div></td>
                <td>{patient.admitDate}</td>
                <td><span className="status">{patient.status}</span></td>
                <td>{money(patient.servicesTotal)}</td>
                <td>{money(patient.paid)}</td>
                <td>{money(patient.debt)}</td>
                <td>{user.role === 'admin' ? <button className="button secondary slim" onClick={() => deletePatient(patient.id)}>O‘chirish</button> : <span className="small">Ruxsat yo‘q</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
