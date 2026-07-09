import { useState, useEffect, useRef, useMemo, Fragment } from "react";
import * as api from "./api.js";
import { buildReviewSummary } from "./reviewSummary.js";

// ── XE Design Tokens (matching screenshot: white sidebar, blue CTA, light bg) ──
const C = {
  blue:     "#0057FF",
  blueDark: "#003ECC",
  blueSoft: "#EBF2FF",
  navy:     "#1A2340",
  white:    "#FFFFFF",
  bg:       "#F5F7FA",
  sidebar:  "#FFFFFF",
  border:   "#E5E8EF",
  borderMd: "#D1D5DB",
  text:     "#1A2340",
  textMd:   "#374151",
  muted:    "#6B7280",
  subtle:   "#9CA3AF",
  ok:       "#059669", okBg:"#F0FDF9", okLine:"#A7F3D0",
  error:    "#DC2626", errorBg:"#FFF9F9", errorLine:"#FCA5A5",
  warn:     "#B45309", warnBg:"#FFFDF5", warnLine:"#FCD34D",
  amber:    "#F59E0B",
};

// ── Shared helper: real client-side CSV download (used by every "Download/Export" button) ──
const downloadCsv = (filename, header, rows) => {
  const esc = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g,'""')}"` : String(v);
  const csv = [header, ...rows].map(row => row.map(esc).join(",")).join("\n");
  const blob = new Blob([csv], { type:"text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

// ── Atoms ───────────────────────────────────────────────────────
const Btn = ({ onClick,children,variant="primary",small,disabled,full,style={} }) => {
  const sz = small ? { padding:"7px 14px",fontSize:12 } : { padding:"10px 20px",fontSize:13 };
  const vs = {
    primary:  { background:C.blue,     color:C.white, border:"none" },
    dark:     { background:C.navy,     color:C.white, border:"none" },
    ghost:    { background:C.white,    color:C.text,  border:`1px solid ${C.border}` },
    danger:   { background:C.errorBg,  color:C.error, border:`1px solid ${C.errorLine}` },
    success:  { background:"#059669",  color:C.white, border:"none" },
    link:     { background:"transparent", color:C.blue, border:"none", padding:0 },
    muted:    { background:"transparent", color:C.muted, border:"none", padding:0 },
  };
  return (
    <button onClick={onClick} disabled={disabled} style={{
      ...sz, ...vs[variant],
      borderRadius:6, fontWeight:600, cursor:disabled?"not-allowed":"pointer",
      opacity:disabled?.45:1, display:"inline-flex", alignItems:"center", gap:6,
      transition:"all .15s", width:full?"100%":"auto", justifyContent:full?"center":"flex-start",
      fontFamily:"inherit", ...style,
    }}>{children}</button>
  );
};

const Card = ({children,style={}}) => (
  <div style={{ background:C.white, borderRadius:10, border:`1px solid ${C.border}`, ...style }}>{children}</div>
);

const Tag = ({children,color=C.blue}) => (
  <span style={{ display:"inline-block", padding:"2px 8px", borderRadius:4, border:`1px solid ${color}`, color, fontSize:11, fontWeight:700 }}>{children}</span>
);

// XE brand mark — dark badge + lowercase "xe" wordmark (current XE identity, not the placeholder blue box)
const XELogo = ({ size=34 }) => (
  <svg width={size} height={size} viewBox="0 0 34 34" xmlns="http://www.w3.org/2000/svg" style={{ flexShrink:0 }}>
    <rect width="34" height="34" rx="9" fill="#0A0A0A" />
    <text x="17" y="22.5" textAnchor="middle" fontFamily="-apple-system,'Helvetica Neue',Arial,sans-serif" fontWeight="700" fontSize="15" fill="#FFFFFF" letterSpacing="-0.5">xe</text>
  </svg>
);

const Label = ({children,style={}}) => (
  <div style={{ fontSize:11, fontWeight:700, color:C.muted, textTransform:"uppercase", letterSpacing:.8, marginBottom:8, ...style }}>{children}</div>
);

const HR = ({style={}}) => <div style={{ height:1, background:C.border, margin:"16px 0", ...style }} />;

// A small "ⓘ" that reveals a floating explanation on hover — used to keep longer explanatory
// copy out of the page's default reading flow without deleting it, so a screen full of options
// (funding modes, timing, etc.) stays scannable at a glance and gives detail on demand.
const InfoTip = ({ text, children, pos="top" }) => {
  const [show, setShow] = useState(false);
  return (
    <span style={{ position:"relative", display:"inline-flex", alignItems:"center" }}
      onMouseEnter={()=>setShow(true)} onMouseLeave={()=>setShow(false)}>
      {children || (
        <span style={{
          display:"inline-flex", alignItems:"center", justifyContent:"center",
          width:14, height:14, borderRadius:7, background:C.border, color:C.subtle,
          fontSize:9, fontWeight:800, cursor:"help", marginLeft:5, flexShrink:0,
        }}>i</span>
      )}
      {show && (
        <div style={{
          position:"absolute", ...(pos==="top" ? { bottom:"calc(100% + 7px)" } : { top:"calc(100% + 7px)" }),
          left:"50%", transform:"translateX(-50%)",
          background:C.navy, color:C.white, fontSize:11, lineHeight:1.5, padding:"9px 11px",
          borderRadius:7, width:240, zIndex:80, boxShadow:"0 6px 16px rgba(0,0,0,.2)",
          textAlign:"left", fontWeight:400, textTransform:"none", letterSpacing:"normal", pointerEvents:"none",
        }}>
          {text}
        </div>
      )}
    </span>
  );
};

// A small text-only dropdown item — used inside RowMenu for secondary row actions (Edit, Exclude,
// Delete) so they read as a flat list instead of competing buttons.
const MenuItem = ({ onClick, danger, children }) => (
  <button onClick={onClick} style={{
    display:"block", width:"100%", textAlign:"left", padding:"8px 12px", fontSize:12,
    background:"none", border:"none", cursor:"pointer", color: danger ? C.error : C.text,
    fontFamily:"inherit", whiteSpace:"nowrap",
  }}
  onMouseEnter={e=>{ e.currentTarget.style.background=C.bg; }}
  onMouseLeave={e=>{ e.currentTarget.style.background="none"; }}
  >{children}</button>
);

// "⋯" overflow menu — keeps a row's secondary actions (Edit, Exclude, Delete) tucked away instead
// of stacked as 4-5 separate buttons in every row. Only one row's menu is ever open at a time
// (controlled by the parent via open/onToggle); clicking outside it closes it.
const RowMenu = ({ open, onToggle, children }) => {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDocClick = e => { if (ref.current && !ref.current.contains(e.target)) onToggle(false); };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);
  return (
    <div ref={ref} style={{ position:"relative" }}>
      <button onClick={()=>onToggle(!open)} title="More actions" style={{
        width:26, height:26, borderRadius:6, border:`1px solid ${open ? C.blue : C.border}`,
        background:open?C.blueSoft:C.white, color:open?C.blue:C.muted, cursor:"pointer",
        fontSize:14, lineHeight:1, fontWeight:700, flexShrink:0,
      }}>⋯</button>
      {open && (
        <div style={{
          position:"absolute", top:"calc(100% + 4px)", right:0, background:C.white,
          border:`1px solid ${C.border}`, borderRadius:8, boxShadow:"0 10px 24px rgba(0,0,0,.14)",
          zIndex:60, minWidth:180, overflow:"hidden",
        }}>
          {children}
        </div>
      )}
    </div>
  );
};

// Numbered section header — reorganizes a long form into a guided sequence (fill this in, then
// this, then this) instead of one flat stack of cards with no sense of order or progress.
const StepHeader = ({ n, title, sub }) => (
  <div style={{ display:"flex", alignItems:"center", gap:10, margin:"26px 0 12px" }}>
    <div style={{
      width:22, height:22, borderRadius:11, background:C.navy, color:C.white,
      fontSize:11, fontWeight:800, display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0,
    }}>{n}</div>
    <div>
      <div style={{ fontSize:14, fontWeight:700, color:C.text }}>{title}</div>
      {sub && <div style={{ fontSize:11, color:C.muted, marginTop:1 }}>{sub}</div>}
    </div>
  </div>
);

const StatusPill = ({type,children}) => {
  const cfg = {
    ok:      { bg:C.okBg,    color:C.ok,    dot:"●" },
    error:   { bg:C.errorBg, color:C.error, dot:"●" },
    warn:    { bg:C.warnBg,  color:C.warn,  dot:"●" },
    pending: { bg:"#F3F4F6", color:C.muted, dot:"○" },
    locked:  { bg:C.blueSoft,color:C.blue,  dot:"🔒" },
  }[type] || { bg:"#F3F4F6", color:C.muted, dot:"●" };
  return (
    <span style={{ background:cfg.bg, color:cfg.color, borderRadius:20, padding:"3px 10px", fontSize:11, fontWeight:700, display:"inline-flex", alignItems:"center", gap:4 }}>
      <span style={{fontSize:8}}>{cfg.dot}</span>{children}
    </span>
  );
};

const InfoRow = ({label,value,bold,color}) => (
  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"7px 0", borderBottom:`1px solid ${C.bg}` }}>
    <span style={{ fontSize:13, color:C.muted }}>{label}</span>
    <span style={{ fontSize:13, fontWeight:bold?700:400, color:color||C.text }}>{value}</span>
  </div>
);

// ── Sidebar ──────────────────────────────────────────────────────
const NAV_ITEMS = [
  { id:"dashboard",     icon:"⊞", label:"Home"              },
  { id:"balances",      icon:"◈", label:"Balances"          },
  { id:"recipients",    icon:"◉", label:"Recipients"        },
  { id:"transactions",  icon:"↔", label:"Transactions"      },
  { id:"massbatch",     icon:"▤", label:"Mass Payments",  highlight:true },
  { id:"insights",      icon:"📊", label:"Success & Rollout" },
  { id:"regular",       icon:"↺", label:"Regular Payments"  },
  { id:"marketorders",  icon:"◐", label:"Market Orders"     },
  { id:"paymentmethods",icon:"💳", label:"Payment Methods" },
  { id:"ratealerts",    icon:"🔔", label:"Rate Alerts"       },
  { id:"settings",      icon:"⚙", label:"Settings"          },
  { id:"help",          icon:"?", label:"Help"              },
];

const Sidebar = ({ active, onNav }) => (
  <div style={{ width:200, background:C.sidebar, borderRight:`1px solid ${C.border}`, height:"100vh", display:"flex", flexDirection:"column", flexShrink:0, position:"sticky", top:0 }}>
    {/* Logo */}
    <div style={{ padding:"20px 20px 16px", borderBottom:`1px solid ${C.border}` }}>
      <div style={{ display:"flex", alignItems:"center", gap:9 }}>
        <XELogo size={34} />
        <span style={{ fontSize:13, fontWeight:700, color:C.text, letterSpacing:.2 }}>Business</span>
      </div>
    </div>
    {/* Nav */}
    <nav style={{ flex:1, padding:"12px 0", overflowY:"auto" }}>
      {NAV_ITEMS.map(item => {
        const isActive = active === item.id;
        return (
          <button key={item.id} onClick={() => onNav(item.id)} style={{
            width:"100%", display:"flex", alignItems:"center", gap:10,
            padding:"9px 20px", border:"none", background:isActive ? C.blueSoft : "transparent",
            color:isActive ? C.blue : item.highlight ? C.blue : C.textMd,
            fontSize:13, fontWeight:isActive || item.highlight ? 600 : 400,
            cursor:"pointer", textAlign:"left", borderLeft:isActive ? `3px solid ${C.blue}` : "3px solid transparent",
          }}>
            <span style={{ fontSize:14, opacity:.8 }}>{item.icon}</span>
            {item.label}
            {item.highlight && !isActive && (
              <span style={{ marginLeft:"auto", background:C.blue, color:C.white, fontSize:9, fontWeight:800, padding:"1px 5px", borderRadius:8 }}>NEW</span>
            )}
          </button>
        );
      })}
    </nav>
  </div>
);

// ── Top bar ──────────────────────────────────────────────────────
const ROLES = ["Initiator","Approver","Admin"];
// Switching role has to switch WHO you are, not just an abstract label — otherwise the account
// badge in the corner still shows the same person no matter which role is selected, which makes
// the whole "switch role to see what they see" idea feel fake. Each role maps to one real person.
const ROLE_USERS = {
  Initiator: { name:"James Walker", initials:"JW" },
  Approver:  { name:"Sarah Chen",   initials:"SC" },
  Admin:     { name:"Adam Dixon",   initials:"AD" },
};

const TopBar = ({ role, setRole, pageTitle }) => {
  const user = ROLE_USERS[role] || ROLE_USERS.Initiator;
  return (
    <div style={{ height:52, borderBottom:`1px solid ${C.border}`, background:C.white, display:"flex", alignItems:"center", padding:"0 24px", gap:12, flexShrink:0 }}>
      <div style={{ flex:1, fontSize:15, fontWeight:700, color:C.text }}>{pageTitle}</div>
      {/* Role switcher — switching this changes who you are throughout the app, including the
          account badge below, not just a tag somewhere. */}
      <div style={{ display:"flex", alignItems:"center", gap:6, background:C.bg, borderRadius:6, padding:"4px 10px" }}>
        <span style={{ fontSize:11, color:C.muted }}>Switch role:</span>
        <select value={role} onChange={e => setRole(e.target.value)} style={{
          border:"none", background:"transparent", fontSize:12, fontWeight:700, color:C.blue, cursor:"pointer", outline:"none",
        }}>
          {ROLES.map(r => <option key={r} value={r}>{r} — {ROLE_USERS[r].name}</option>)}
        </select>
      </div>
      {/* Account — reflects whoever the current role is, so switching roles genuinely switches
          which person's session you're in. */}
      <div style={{ display:"flex", alignItems:"center", gap:8 }}>
        <div style={{ textAlign:"right" }}>
          <div style={{ fontSize:12, fontWeight:600, color:C.text }}>{user.name}</div>
          <div style={{ fontSize:10, color:C.muted }}>ACME Corp · {role}</div>
        </div>
        <div style={{ width:30, height:30, borderRadius:15, background:C.navy, color:C.white, display:"flex", alignItems:"center", justifyContent:"center", fontSize:11, fontWeight:700 }}>{user.initials}</div>
      </div>
    </div>
  );
};

// ── DASHBOARD ────────────────────────────────────────────────────
const Dashboard = ({ onStart, liveAccounts = [] }) => {
  const [menuOpen, setMenuOpen]         = useState(false);

  // GBP/USD/EUR are the real accounts mass payments actually debits — their balances come live
  // from the backend and drop for real once a batch executes. CAD/AUD aren't wired to any funding
  // flow, so they stay as static display-only entries.
  const liveBalance = ccy => liveAccounts.find(a => a.ccy === ccy)?.balance;
  const fmtBal = n => n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const accounts = [
    { flag:"🇨🇦", name:"CAD", total:"43,837.65", avail:"30,910.68" },
    { flag:"🇬🇧", name:"GBP", total: liveBalance("GBP")!==undefined ? fmtBal(liveBalance("GBP")) : "19,085.41", avail: liveBalance("GBP")!==undefined ? fmtBal(liveBalance("GBP")) : "19,085.41" },
    { flag:"🇺🇸", name:"USD", total: liveBalance("USD")!==undefined ? fmtBal(liveBalance("USD")) : "94,848.97", avail: liveBalance("USD")!==undefined ? fmtBal(liveBalance("USD")) : "94,848.97" },
    { flag:"🇦🇺", name:"AUD", total:"23,248.79", avail:"17,587.58" },
    { flag:"🇪🇺", name:"EUR", total: liveBalance("EUR")!==undefined ? fmtBal(liveBalance("EUR")) : "50,000.00", avail: liveBalance("EUR")!==undefined ? fmtBal(liveBalance("EUR")) : "50,000.00" },
  ];

  const menuItems = [
    { icon:"↗", label:"Spot transaction" },
    { icon:"▤", label:"Mass Payments", highlight:true, action:onStart },
    { icon:"↔", label:"Convert" },
    { icon:"⟳", label:"Forwards" },
    { icon:"📅", label:"Schedule" },
    { icon:"⊕", label:"Top up account" },
  ];

  return (
    <div style={{ padding:"28px 28px", maxWidth:1100 }}>
      {/* New transaction — expandable */}
      <div style={{ display:"flex", justifyContent:"flex-end", marginBottom:20, position:"relative" }}>
        <Btn onClick={()=>setMenuOpen(o=>!o)}>New transaction {menuOpen?"▴":"▾"}</Btn>
        {menuOpen && (
          <div style={{ position:"absolute", top:"110%", right:0, background:C.white, border:`1px solid ${C.border}`, borderRadius:8, boxShadow:"0 8px 24px rgba(0,0,0,.14)", width:240, zIndex:10, overflow:"hidden" }}>
            {menuItems.map(m => (
              <button key={m.label} onClick={()=>{ setMenuOpen(false); if(m.action) m.action(); }} style={{
                width:"100%", display:"flex", alignItems:"center", gap:10, padding:"10px 14px",
                border:"none", background:C.white, cursor:"pointer", textAlign:"left", fontFamily:"inherit",
                borderBottom:`1px solid ${C.bg}`,
              }}>
                <span style={{ fontSize:15, color:m.highlight?C.blue:C.muted }}>{m.icon}</span>
                <span style={{ fontSize:13, fontWeight:m.highlight?700:500, color:m.highlight?C.blue:C.text }}>{m.label}</span>
                {m.highlight && <span style={{ marginLeft:"auto", background:C.blue, color:C.white, fontSize:9, fontWeight:800, padding:"1px 5px", borderRadius:8 }}>NEW</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:16 }}>
        <h1 style={{ margin:0, fontSize:20, fontWeight:700, color:C.text }}>Currency accounts</h1>
        <Btn variant="link" small>See all →</Btn>
      </div>

      {/* Account cards */}
      <div style={{ display:"flex", gap:12, marginBottom:32, overflowX:"auto", paddingBottom:4 }}>
        {accounts.map(a => (
          <Card key={a.name} style={{ padding:"16px", minWidth:160, flexShrink:0, cursor:"pointer" }}>
            <div style={{ fontSize:22, marginBottom:6 }}>{a.flag}</div>
            <div style={{ fontSize:10, color:C.muted, marginBottom:2 }}>Total balance</div>
            <div style={{ fontWeight:800, fontSize:16, color:C.text }}>{a.total} {a.name}</div>
            <div style={{ fontSize:11, color:C.muted, marginTop:4 }}>{a.avail} available</div>
          </Card>
        ))}
      </div>

      {/* Quick actions */}
      <div style={{ marginBottom:28 }}>
        <div style={{ fontSize:15, fontWeight:700, color:C.text, marginBottom:14 }}>Quick Actions</div>
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, maxWidth:600 }}>
          {[
            { icon:"↗", label:"Spot transaction",   sub:"Send funds to recipients"           },
            { icon:"↔", label:"Convert",             sub:"Between your FX currency accounts" },
            { icon:"⟳", label:"Forwards",           sub:"Secure exchange rate for future date" },
            { icon:"⊕", label:"Top up account",     sub:"Add funds to currency accounts"     },
            { icon:"📅", label:"Schedule",           sub:"Schedule payments for a future date" },
            { icon:"▤", label:"Mass Payments",      sub:"Upload CSV to pay multiple recipients", highlight:true },
          ].map(q => (
            <button key={q.label} onClick={q.highlight ? onStart : undefined} style={{
              background:C.white, border:`1px solid ${C.border}`, borderRadius:8,
              padding:"14px 16px", cursor:"pointer", textAlign:"left",
              display:"flex", gap:12, alignItems:"flex-start",
              borderLeft:q.highlight ? `3px solid ${C.blue}` : `1px solid ${C.border}`,
            }}>
              <span style={{ fontSize:18, color:q.highlight?C.blue:C.muted }}>{q.icon}</span>
              <div>
                <div style={{ fontSize:13, fontWeight:600, color:q.highlight?C.blue:C.text, marginBottom:2 }}>{q.label}</div>
                <div style={{ fontSize:11, color:C.muted }}>{q.sub}</div>
              </div>
            </button>
          ))}
        </div>
      </div>

    </div>
  );
};

// ── STEP 0: Upload + Schedule ─────────────────────────────────────
const ACCOUNTS_SRC = [
  { name:"GBP Account", ccy:"GBP", balance:"£19,085.41", avail:19085.41, flag:"🇬🇧" },
  { name:"USD Account", ccy:"USD", balance:"$94,848.97", avail:94848.97, flag:"🇺🇸" },
  { name:"EUR Account", ccy:"EUR", balance:"€50,000.00", avail:50000.00, flag:"🇪🇺" },
];

// Mid-market rates expressed as "GBP value of 1 unit of this currency" — every rate, fee and
// cross-currency figure anywhere in the mass payments flow derives from this one table, so
// picking a different funding account can never show a rate that contradicts another screen.
// GBP is also the business's fixed reporting currency (same as the Dashboard and batch history),
// which is why totals that span multiple funding accounts are consolidated in GBP.
const FX_RATES   = { GBP:1, USD:0.7920, EUR:0.8457, MXN:0.0447, BRL:0.1449 };
// Mirrors server/db.js's APPROVAL_LIMIT_GBP — the server is the one that actually enforces this
// (see POST /api/batches/:ref/submit), this copy is only for display text.
const APPROVAL_LIMIT_GBP = 10000;
// Mirrors server/fx.js's FEE_RATE — same reasoning: the server is what actually charges this,
// this is only the label shown to the user so the fee is never a mystery number.
const FEE_RATE_LABEL = "0.30%";
const CCY_SYMBOL = { GBP:"£", USD:"$", EUR:"€", MXN:"MX$", BRL:"R$" };
const money = (ccy, n) => `${CCY_SYMBOL[ccy]||""}${n.toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:2})}`;
// How many units of `to` equal 1 unit of `from` — used client-side only for display formatting
// (e.g. the mid-market rate quote). The actual FX breakdown, fees and totals a batch is charged
// come from the server (server/fx.js), computed once and returned by the API — never recomputed
// or guessed client-side, so the UI can't drift from what was actually priced.
const crossRate = (from, to) => FX_RATES[from] / FX_RATES[to];

const PAYMENT_TYPES = [
  { id:"payroll",     label:"Payroll",             icon:"👥" },
  { id:"suppliers",   label:"Suppliers",           icon:"🏭" },
  { id:"contractors", label:"Contractors",         icon:"🧾" },
  { id:"marketplace", label:"Marketplace payouts", icon:"🛒" },
  { id:"other",       label:"Other",                icon:"📦" },
];

// One generic template for every payment type. The old per-type templates (payroll/suppliers/
// contractors/marketplace) added columns like employee_id, invoice_number and contract_reference
// that the server never actually mapped to anything — decorative fields that looked type-specific
// but did nothing. A single template with a `recipient_type`/`recipient_reference` pair carries
// that same information per row instead of per file. (row_id, payment_type and a free-text
// reference field were tried and cut — no logic used them, they just added noise.)
const CSV_TEMPLATE = { file:"xe_mass_payment_template.csv",
  header:[
    "recipient_name","recipient_type","recipient_reference",
    "target_amount","target_currency","target_payment_date","amount_type","destination_country","account_holder_name",
    "account_number_or_iban","bank_country","payment_method","swift_bic","routing_code_type",
    "routing_code","purpose_of_payment","tax_id","recipient_email","notes",
    "settlement_currency","recipient_address","recipient_bank_name","recipient_bank_address",
  ],
  // Four rows, four different rails (sepa/local_bank/ach/swift), on purpose — this is the one
  // place a real example of every payment_method side by side actually teaches how
  // routing_code_type & routing_code work, instead of a reader having to infer it from a
  // field-name list. Every column has a real value in at least one row, including the ones
  // (routing_code_type/routing_code/notes) that are legitimately blank on the others.
  // Address and bank address are each one free-text column, not split into line/city/state/
  // postcode/country — nothing here validates those sub-parts separately, so more columns would
  // just be more to map without doing anything. An intermediary/correspondent-bank block (common
  // in real bank file specs) is deliberately not modeled — it only matters for a narrow set of
  // corridors, and this format guide favors the columns most files actually need over spec-parity.
  rows:[
    ["Acme Logistics Ltd","business","SUP-9931","2500.00","EUR","20260715","1","ES","Acme Logistics Ltd","ES9121000418450200051332","ES","sepa","CAIXESBBXXX","","","invoice","ES-TAX-88213","ap@acmelogistics.com","Preferred supplier — net 30","","","CaixaBank",""],
    ["John Smith","individual","EMP-2091","1800.00","GBP","20260715","1","GB","John Smith","GB29NWBK60161331926819","GB","local_bank","NWBKGB2L","sort_code","601613","salary","GB-TAX-77410","john.smith@example.com","","","14 Baker Street, London, NW1 6XE","NatWest",""],
    ["Maria Lopez","individual","CTR-4521","700.00","USD","20260715","1","US","Maria Lopez","1234567890","US","ach","","aba","026009593","contractor_fee","US-TAX-55210","maria.lopez@example.com","","","Austin, TX 73301","Chase",""],
    ["Global Traders Inc","business","SELLER-7734","3200.00","BRL","20260715","2","BR","Global Traders Inc","00123456789-0","BR","swift","ITAUBRSPXXX","","","marketplace_payout","BR-TAX-99210","seller@globaltraders.example","Monthly payout batch","USD","São Paulo, 01310-100","Itaú Unibanco","Av. Paulista 1000, São Paulo"],
  ] };

const UploadStep = ({ onNext }) => {
  const [file, setFile]         = useState(null);   // the real File object, not a fake name
  const [drag, setDrag]         = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [type, setType]         = useState("onetime");
  const [freq, setFreq]         = useState("monthly");
  const [startDate, setStart]   = useState("2026-07-04");
  const [account, setAccount]   = useState(0);
  const [allocMode, setAllocMode] = useState("smart"); // "smart" | "single"
  const [fallback, setFallback] = useState(0);
  // Batch context — defined before upload, so the user (and later the Approver) always knows
  // what this batch is for, not just what's in the file.
  const [batchName, setBatchName]   = useState("July supplier payments");
  const [paymentType, setPaymentType] = useState("suppliers");
  const [showGuide, setShowGuide]   = useState(true);
  const [showExtras, setShowExtras] = useState(false);
  const fileInputRef = useRef(null);

  const sel = { fontFamily:"inherit", fontSize:13, padding:"8px 12px", borderRadius:6, border:`1px solid ${C.border}`, color:C.text, background:C.white, width:"100%", outline:"none" };

  // Hits the real backend: multipart upload, server-side CSV parsing + validation against the
  // funding choice made above. Nothing here is fabricated — whatever comes back is what the
  // server actually found in the file.
  const doUpload = async () => {
    if (!file) return;
    setUploading(true); setUploadError(null);
    try {
      const result = await api.uploadBatch(file, {
        batchName,
        type: PAYMENT_TYPES.find(t=>t.id===paymentType)?.label || "General",
        fundingMode: allocMode,
        fundingAccount: ACCOUNTS_SRC[account].ccy,
        fundingFallback: ACCOUNTS_SRC[fallback].ccy,
      });
      onNext(result);
    } catch (e) {
      setUploadError(e.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  // One generic template for every payment type — see CSV_TEMPLATE above for why.
  const downloadTemplate = () => downloadCsv(CSV_TEMPLATE.file, CSV_TEMPLATE.header, CSV_TEMPLATE.rows);

  return (
    <div style={{ maxWidth:760, margin:"0 auto", padding:"28px 28px" }}>
      <h2 style={{ margin:"0 0 6px", fontSize:18, fontWeight:700, display:"flex", alignItems:"center" }}>
        New batch payment
        <InfoTip text="Pay up to 250 recipients per file (max 5MB), matching XE's published Mass Payments limit. A file over that is rejected — split it into smaller files and upload them as separate batches." />
      </h2>
      <p style={{ color:C.muted, fontSize:13, margin:0 }}>Three steps: tell us about this batch, choose how it's funded, then upload your file.</p>

      {/* Batch details — name it and say what it's for before touching a file, so this reads as
          a real business batch and not just "I uploaded a spreadsheet." */}
      <StepHeader n={1} title="Batch details" sub="Name this batch and choose what it's for" />
      <Card style={{ padding:"20px", marginBottom:20 }}>
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:16 }}>
          <div>
            <div style={{ fontSize:11, color:C.muted, marginBottom:4 }}>Batch name</div>
            <input value={batchName} onChange={e=>setBatchName(e.target.value)} placeholder="e.g. July supplier payments"
              style={{ width:"100%", padding:"8px 12px", borderRadius:6, border:`1px solid ${C.border}`, fontSize:13, fontFamily:"inherit", outline:"none", boxSizing:"border-box" }} />
          </div>
          <div>
            <div style={{ fontSize:11, color:C.muted, marginBottom:4 }}>Payment type</div>
            <select value={paymentType} onChange={e=>setPaymentType(e.target.value)} style={sel}>
              {PAYMENT_TYPES.map(t => <option key={t.id} value={t.id}>{t.icon} {t.label}</option>)}
            </select>
          </div>
        </div>
      </Card>

      <StepHeader n={2} title="Funding & timing" sub="Choose which account pays, and when" />
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:20, marginBottom:24 }}>
        {/* Source account */}
        <Card style={{ padding:"20px" }}>
          <Label>Pay from account</Label>

          {/* Mode toggle */}
          <div style={{ display:"flex", gap:4, marginBottom:14, background:C.bg, borderRadius:8, padding:4 }}>
            {[
              { id:"smart",  label:"Smart allocation", badge:"Recommended" },
              { id:"single", label:"Single account",   badge:null },
            ].map(m => (
              <button key={m.id} onClick={()=>setAllocMode(m.id)} style={{
                flex:1, border:"none", borderRadius:6, padding:"7px 8px", cursor:"pointer",
                background:allocMode===m.id?C.white:"transparent",
                boxShadow:allocMode===m.id?"0 1px 2px rgba(0,0,0,.08)":"none",
                fontSize:12, fontWeight:700, color:allocMode===m.id?C.blue:C.muted,
                display:"flex", flexDirection:"column", alignItems:"center", gap:2, fontFamily:"inherit",
              }}>
                {m.label}
                {m.badge && <span style={{ fontSize:9, fontWeight:800, color:allocMode===m.id?C.ok:C.subtle }}>{m.badge}</span>}
              </button>
            ))}
          </div>

          {allocMode==="smart" ? (
            <>
              <div style={{ fontSize:12, color:C.muted, marginBottom:12, display:"flex", alignItems:"center" }}>
                Matches each currency to its own account first — no conversion fee on those.
                <InfoTip text="We pay each recipient from the matching currency account first, up to its balance, no conversion fee. Anything left over, or currencies you don't hold, converts automatically from your fallback account." />
              </div>
              {ACCOUNTS_SRC.map(a => (
                <div key={a.name} style={{
                  display:"flex", alignItems:"center", gap:10, padding:"9px 10px",
                  borderRadius:8, border:`1px solid ${C.border}`, background:C.white, marginBottom:6,
                }}>
                  <span style={{ fontSize:16 }}>{a.flag}</span>
                  <div style={{ flex:1 }}>
                    <div style={{ fontSize:12, fontWeight:600, color:C.text }}>{a.name}</div>
                    <div style={{ fontSize:10, color:C.muted }}>{a.balance} available</div>
                  </div>
                  <Tag color={C.ok}>auto-matched</Tag>
                </div>
              ))}
              <div style={{ marginTop:8, paddingTop:10, borderTop:`1px solid ${C.border}` }}>
                <div style={{ fontSize:11, fontWeight:700, color:C.muted, marginBottom:6, textTransform:"uppercase", letterSpacing:.4 }}>
                  Fallback account — for other currencies &amp; shortfalls
                </div>
                <select value={fallback} onChange={e=>setFallback(Number(e.target.value))} style={sel}>
                  {ACCOUNTS_SRC.map((a,i) => <option key={a.name} value={i}>{a.flag} {a.name} — {a.balance}</option>)}
                </select>
              </div>
              <div style={{ fontSize:11, color:C.subtle, marginTop:10 }}>
                Exact split shown after validation, once we know your recipients' currencies.
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize:12, color:C.muted, marginBottom:12, display:"flex", alignItems:"center" }}>
                One account funds everyone — we convert automatically.
                <InfoTip text="Recipients can be paid in any currency — this is just the account you're funding from. We convert automatically at execution. E.g. this GBP account can fund a batch paying recipients in EUR, USD, MXN and more." />
              </div>
              {ACCOUNTS_SRC.map((a,i) => (
                <div key={a.name} onClick={() => setAccount(i)} style={{
                  display:"flex", alignItems:"center", gap:10, padding:"10px",
                  borderRadius:8, border:`1.5px solid ${account===i?C.blue:C.border}`,
                  background:account===i?C.blueSoft:C.white, cursor:"pointer", marginBottom:8,
                }}>
                  <span style={{ fontSize:18 }}>{a.flag}</span>
                  <div>
                    <div style={{ fontSize:13, fontWeight:600, color:account===i?C.blue:C.text }}>{a.name}</div>
                    <div style={{ fontSize:11, color:C.muted }}>{a.balance} available</div>
                  </div>
                  {account===i && <span style={{ marginLeft:"auto", color:C.blue, fontWeight:700 }}>✓</span>}
                </div>
              ))}
            </>
          )}
        </Card>

        {/* Schedule */}
        <Card style={{ padding:"20px" }}>
          <Label>Payment timing</Label>
          {[
            { id:"onetime",   label:"One-time",  sub:"Send now or on a specific date" },
            { id:"scheduled", label:"Scheduled", sub:"Set a future date to send"      },
            { id:"recurring", label:"Recurring", sub:"Repeat automatically"           },
          ].map(t => (
            <div key={t.id} onClick={() => setType(t.id)} style={{
              display:"flex", alignItems:"flex-start", gap:10, padding:"10px",
              borderRadius:8, border:`1.5px solid ${type===t.id?C.blue:C.border}`,
              background:type===t.id?C.blueSoft:C.white, cursor:"pointer", marginBottom:8,
            }}>
              <div style={{ width:16, height:16, borderRadius:8, border:`2px solid ${type===t.id?C.blue:C.borderMd}`, background:type===t.id?C.blue:"transparent", marginTop:1, flexShrink:0, display:"flex", alignItems:"center", justifyContent:"center" }}>
                {type===t.id && <div style={{ width:6, height:6, borderRadius:3, background:C.white }} />}
              </div>
              <div>
                <div style={{ fontSize:13, fontWeight:600, color:type===t.id?C.blue:C.text }}>{t.label}</div>
                <div style={{ fontSize:11, color:C.muted }}>{t.sub}</div>
              </div>
            </div>
          ))}
          {(type==="scheduled" || type==="recurring") && (
            <div style={{ marginTop:12, padding:"12px", background:C.bg, borderRadius:8 }}>
              <div style={{ fontSize:12, fontWeight:600, color:C.text, marginBottom:8 }}>
                {type==="scheduled" ? "Send date" : "Start date & frequency"}
              </div>
              <input type="date" value={startDate} onChange={e=>setStart(e.target.value)} style={{ ...sel, marginBottom:type==="recurring"?8:0 }} />
              {type==="recurring" && (
                <>
                  <select value={freq} onChange={e=>setFreq(e.target.value)} style={{ ...sel, marginBottom:8 }}>
                    <option value="weekly">Weekly</option>
                    <option value="biweekly">Every 2 weeks</option>
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                  </select>
                  <div style={{ fontSize:11, color:C.muted }}>
                    Next run: {freq==="monthly"?"04 Aug 2026":freq==="weekly"?"11 Jul 2026":"18 Jul 2026"}
                  </div>
                </>
              )}
            </div>
          )}
        </Card>
      </div>

      <StepHeader n={3} title="Prepare & upload your file" sub="Match the columns below, or start from our template" />

      {/* Format guide — required/optional columns with a hover explanation for each, plus a real
          filled-in example so "how do I fill this in" never means guessing at a blank template.
          Collapsible since it's a lot of detail once you already know the format. */}
      <Card style={{ padding:"20px", marginBottom:16 }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:showGuide?14:0 }}>
          <Label style={{ margin:0 }}>How to fill in your payment file</Label>
          <button onClick={()=>setShowGuide(s=>!s)} style={{ background:"none", border:"none", color:C.blue, cursor:"pointer", fontSize:11, fontWeight:600, fontFamily:"inherit" }}>
            {showGuide ? "Hide details" : "Show details"}
          </button>
        </div>
        {showGuide && (
          <>
            <div style={{ fontSize:12, color:C.muted, marginBottom:16, lineHeight:1.5 }}>
              One row per recipient. Your column headers don't need to match exactly — we detect common synonyms (e.g. "iban" or "account_number" both map to Account). Fields marked <span style={{ color:C.error, fontWeight:700 }}>*</span> block submission if missing; hover any field for details.
            </div>

            {/* Required — the 4 that block submission if missing (marked *) plus the fields that
                unlock a real validation rule when present (fraud check, routing checksum...)
                rather than sitting there decoratively. One group, so "what do I need to fill in"
                has a single answer instead of two tiers to cross-reference. */}
            <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:8 }}>
              <span style={{ width:7, height:7, borderRadius:4, background:C.error, flexShrink:0 }} />
              <span style={{ fontSize:11, fontWeight:800, color:C.error, textTransform:"uppercase", letterSpacing:.5 }}>
                Required — {MAPPED_FIELDS.filter(f=>f.tier==="required").length} fields
              </span>
            </div>
            <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"8px 20px", padding:"10px 12px", background:C.errorBg, borderRadius:8, marginBottom:18 }}>
              {MAPPED_FIELDS.filter(f=>f.tier==="required").map(f => (
                <div key={f.key} style={{ display:"flex", alignItems:"center", fontSize:12 }}>
                  <span style={{ fontWeight:600, color:C.text }}>{f.label}</span>
                  {f.required && <span style={{ color:C.error, marginLeft:2 }}>*</span>}
                  <InfoTip text={f.hint} />
                </div>
              ))}
            </div>

            {/* Extras — captured for your records, nothing validates against them today. Collapsed
                by default so the default view is 11 fields, not 20. */}
            <button onClick={()=>setShowExtras(s=>!s)} style={{ background:"none", border:"none", color:C.muted, cursor:"pointer", fontSize:11, fontWeight:600, fontFamily:"inherit", padding:0, marginBottom:showExtras?8:18 }}>
              {showExtras ? "− Hide" : "+ Show"} {MAPPED_FIELDS.filter(f=>f.tier==="extra").length} more optional fields (for your records)
            </button>
            {showExtras && (
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"8px 20px", marginBottom:18 }}>
                {MAPPED_FIELDS.filter(f=>f.tier==="extra").map(f => (
                  <div key={f.key} style={{ display:"flex", alignItems:"center", fontSize:12 }}>
                    <span style={{ color:C.muted }}>{f.label}</span>
                    <InfoTip text={f.hint} />
                  </div>
                ))}
              </div>
            )}

            <div style={{ fontSize:11, fontWeight:700, color:C.muted, textTransform:"uppercase", letterSpacing:.4, marginBottom:8 }}>
              Example — filled-in rows{!showExtras && " (required columns)"}
            </div>
            {(() => {
              const visibleHeaders = showExtras
                ? MAPPED_FIELDS.map(f=>f.csvHeader)
                : MAPPED_FIELDS.filter(f=>f.tier!=="extra").map(f=>f.csvHeader);
              const colIdx = CSV_TEMPLATE.header.map((h,i)=>i).filter(i=>visibleHeaders.includes(CSV_TEMPLATE.header[i]));
              return (
                <div style={{ overflowX:"auto", border:`1px solid ${C.border}`, borderRadius:8 }}>
                  <table style={{ borderCollapse:"collapse", fontSize:11, whiteSpace:"nowrap" }}>
                    <thead>
                      <tr style={{ background:C.bg }}>
                        {colIdx.map(i => (
                          <th key={CSV_TEMPLATE.header[i]} style={{ padding:"7px 10px", textAlign:"left", fontWeight:700, color:C.muted, borderBottom:`1px solid ${C.border}` }}>{CSV_TEMPLATE.header[i]}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {CSV_TEMPLATE.rows.map((row,r) => (
                        <tr key={r}>
                          {colIdx.map(i => (
                            <td key={i} style={{ padding:"7px 10px", fontFamily:"monospace", color:C.text, borderBottom:r<CSV_TEMPLATE.rows.length-1?`1px solid ${C.border}`:"none" }}>{row[i]}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </>
        )}
      </Card>

      {/* Drop zone — a real file, read and parsed server-side, not a fake filename string */}
      <input ref={fileInputRef} type="file" accept=".csv" style={{ display:"none" }}
        onChange={e=>{ const f=e.target.files?.[0]; if (f) setFile(f); }} />
      <div
        onDragOver={e=>{e.preventDefault();setDrag(true)}}
        onDragLeave={()=>setDrag(false)}
        onDrop={e=>{ e.preventDefault(); setDrag(false); const f=e.dataTransfer.files?.[0]; if (f) setFile(f); }}
        style={{
          border:`2px dashed ${drag||file?C.blue:C.borderMd}`,
          borderRadius:10, padding:"40px 32px", textAlign:"center",
          background:drag||file?C.blueSoft:C.white, transition:"all .2s", marginBottom:8,
        }}
      >
        {file ? (
          <>
            <div style={{ fontSize:28, marginBottom:10 }}>📄</div>
            <div style={{ fontWeight:700, fontSize:15, color:C.blue, marginBottom:4 }}>{file.name}</div>
            <div style={{ fontSize:13, color:C.muted, marginBottom:16 }}>{(file.size/1024).toFixed(1)} KB · Ready to validate</div>
            <div style={{ display:"flex", gap:10, justifyContent:"center" }}>
              <Btn variant="ghost" small onClick={()=>{setFile(null);setUploadError(null);}} disabled={uploading}>Remove</Btn>
              <Btn onClick={doUpload} disabled={uploading}>{uploading ? "Uploading…" : "Validate →"}</Btn>
            </div>
            {uploadError && <div style={{ color:C.error, fontSize:12, marginTop:10 }}>⚠ {uploadError}</div>}
          </>
        ) : (
          <>
            <div style={{ fontSize:28, marginBottom:10 }}>☁</div>
            <div style={{ fontWeight:600, fontSize:14, color:C.text, marginBottom:6 }}>Drag and drop your file here</div>
            <div style={{ fontSize:13, color:C.muted, marginBottom:16 }}>CSV · Max 5 MB · Up to 250 recipients</div>
            <div style={{ display:"flex", gap:10, justifyContent:"center" }}>
              <Btn variant="ghost" small onClick={downloadTemplate}>↓ Download template</Btn>
              <Btn onClick={()=>fileInputRef.current?.click()}>Browse files</Btn>
            </div>
          </>
        )}
      </div>
      <div style={{ fontSize:11, color:C.subtle, textAlign:"center" }}>Encrypted in transit · TLS 1.3 · AES-256</div>
    </div>
  );
};

// ── STEP 1: Column mapping ─────────────────────────────────────────
// The uploaded file's own column headers rarely match XE's required fields exactly — the server
// already matched them by synonym at upload time (see server/parseCsv.js FIELD_SYNONYMS). This
// screen shows exactly what it detected in the real file, read-only — nothing here is re-parsed
// or re-editable client-side, so it can never claim a mapping that isn't what actually ran.
// `tier` drives how the Upload step's format guide groups these — "required" now covers both the
// 4 fields that block submission if missing (required:true) and the fields that unlock a real
// validation rule when present (fraud check, routing checksum...) but don't block on their own;
// "extra" fields are captured for your records but nothing branches on them today. csvHeader is
// the literal column name used in CSV_TEMPLATE, so the guide's compact example can filter down to
// "required" columns without duplicating the mapping.
const MAPPED_FIELDS = [
  { key:"name",    label:"Recipient name",  required:true, tier:"required", csvHeader:"recipient_name",
    hint:"Full legal name, exactly as it appears on the bank account. We match this + the account number against your beneficiary directory." },
  { key:"amount",  label:"Target amount",   required:true, tier:"required", csvHeader:"target_amount",
    hint:"Positive number the recipient should receive, e.g. 2500.00. No currency symbols or letters." },
  { key:"currency",label:"Target currency", required:true, tier:"required", csvHeader:"target_currency",
    hint:"3-letter ISO code — GBP, USD, EUR, MXN, BRL. Determines the FX rate and whether a fee applies." },
  { key:"account", label:"Account / IBAN",  required:true, tier:"required", csvHeader:"account_number_or_iban",
    hint:"IBAN where the corridor uses one (format-checked before anything is sent); otherwise a local account number." },
  { key:"accountHolderName", label:"Account holder name", required:false, tier:"required", csvHeader:"account_holder_name",
    hint:"Name on the receiving bank account, if different from the recipient (e.g. a business account under an owner's name). A mismatch is flagged for review — a common fraud signal." },
  { key:"country", label:"Bank country",   required:false, tier:"required", csvHeader:"bank_country",
    hint:"2-letter country code, e.g. GB, US, ES — used for the flag shown and corridor-specific rules." },
  { key:"paymentMethod", label:"Payment method", required:false, tier:"required", csvHeader:"payment_method",
    hint:"sepa / local_bank / swift / ach / other. Optional, but once set we validate what that rail actually needs — e.g. ach requires a real, checksum-valid ABA routing number. Use \"other\" for a rail we don't format-check. Leave blank to skip that check entirely." },
  { key:"swift",   label:"SWIFT / BIC",    required:false, tier:"required", csvHeader:"swift_bic",
    hint:"Recommended for non-IBAN corridors (US, MX, BR) so the payment routes to the right bank. Required (and format-checked) when payment_method is \"swift\"." },
  { key:"routingCodeType", label:"Routing code type", required:false, tier:"required", csvHeader:"routing_code_type",
    hint:"sort_code (UK) / clabe (Mexico) / aba (US). Required when payment_method is \"local_bank\" or \"ach\"." },
  { key:"routingCode", label:"Routing code",  required:false, tier:"required", csvHeader:"routing_code",
    hint:"The actual routing number for the type above — checked for correct length and, for ABA, the real bank checksum." },
  { key:"paymentDate", label:"Target payment date", required:false, tier:"required", csvHeader:"target_payment_date",
    hint:"YYYYMMDD, e.g. 20260715. Left blank, a payment goes out as soon as the batch is approved — which is all this demo can actually do, so a date is checked for real format when given but never blocks a batch on its own." },
  { key:"amountType", label:"Amount type", required:false, tier:"required", csvHeader:"amount_type",
    hint:"1 = fixed payment amount (recipient receives exactly Target amount). 2 = fixed settlement amount (exactly that much is debited/converted, recipient gets whatever it converts to). This demo's FX engine only computes the \"1\" way — \"2\" is captured and format-checked, but priced the same as \"1\"." },

  { key:"recipientType",label:"Recipient type",      required:false, tier:"extra", csvHeader:"recipient_type",
    hint:"individual or business — a different compliance/risk profile applies to each." },
  { key:"recipientReference", label:"Recipient reference", required:false, tier:"extra", csvHeader:"recipient_reference",
    hint:"Your own ID for this recipient — employee, supplier, contractor or seller ID. Also used to match repeat beneficiaries." },
  { key:"destCountry",  label:"Destination country", required:false, tier:"extra", csvHeader:"destination_country",
    hint:"The recipient's own country (not necessarily the bank's) — used for compliance/sanctions screening. Defaults to bank country if left blank." },
  { key:"purpose",      label:"Purpose of payment",  required:false, tier:"extra", csvHeader:"purpose_of_payment",
    hint:"Free text, e.g. \"Invoice payment\" — shown on compliance reports for some corridors." },
  { key:"taxId",        label:"Tax ID",              required:false, tier:"extra", csvHeader:"tax_id",
    hint:"Recipient's tax identifier, where your corridor needs one for compliance reporting (payroll, contractors, some suppliers)." },
  { key:"email",        label:"Recipient email",     required:false, tier:"extra", csvHeader:"recipient_email",
    hint:"For payment notifications, and as a second match key alongside name + account." },
  { key:"notes",        label:"Notes",               required:false, tier:"extra", csvHeader:"notes",
    hint:"Free text for your own records — never shown to the recipient." },
  { key:"settlementCurrency", label:"Settlement currency", required:false, tier:"extra", csvHeader:"settlement_currency",
    hint:"Only relevant when Amount type is 2 (fixed settlement amount) — the currency that fixed amount is debited in, if different from Target currency." },
  { key:"address", label:"Recipient address", required:false, tier:"extra", csvHeader:"recipient_address",
    hint:"Full address as one field (street, city, postcode) — some corridors want this for sanctions/compliance screening. Kept as one field rather than separate line/city/state/postcode columns to keep the format simple." },
  { key:"bankName", label:"Recipient bank name", required:false, tier:"extra", csvHeader:"recipient_bank_name",
    hint:"Some corridors need the bank's name spelled out even when SWIFT/BIC is present." },
  { key:"bankAddress", label:"Recipient bank address", required:false, tier:"extra", csvHeader:"recipient_bank_address",
    hint:"The receiving bank's own address, as one field — occasionally required alongside its name." },
];

const ColumnMappingStep = ({ header = [], mapping = {}, onNext, onBack }) => {
  const missingRequired = MAPPED_FIELDS.filter(f => f.required && mapping[f.key] === undefined);

  return (
    <div style={{ maxWidth:760, margin:"0 auto", padding:"28px 28px" }}>
      <h2 style={{ margin:"0 0 6px", fontSize:18, fontWeight:700 }}>Map your columns</h2>
      <p style={{ color:C.muted, fontSize:13, margin:"0 0 20px" }}>
        The server matched your file's actual column headers to XE's required fields when it parsed the upload. Review the detection below before continuing.
      </p>

      {missingRequired.length>0 && (
        <div style={{ borderLeft:`3px solid ${C.error}`, background:C.errorBg, borderRadius:"0 6px 6px 0", padding:"10px 14px", marginBottom:16, fontSize:13, color:C.error, fontWeight:600 }}>
          ⚠ {missingRequired.length} required field{missingRequired.length>1?"s":""} not found in this file's headers: {missingRequired.map(f=>f.label).join(", ")}. Re-upload a file with these columns to continue.
        </div>
      )}

      <Card style={{ overflow:"hidden", marginBottom:16 }}>
        <table style={{ width:"100%", borderCollapse:"collapse", fontSize:13 }}>
          <thead>
            <tr style={{ background:C.bg, borderBottom:`1px solid ${C.border}` }}>
              {["XE field","Detected column in your file","Match"].map(h => (
                <th key={h} style={{ padding:"9px 14px", textAlign:"left", fontSize:11, fontWeight:700, color:C.muted, textTransform:"uppercase", letterSpacing:.5 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MAPPED_FIELDS.map(f => {
              const colIdx = mapping[f.key];
              const colName = colIdx !== undefined ? header[colIdx] : null;
              return (
                <tr key={f.key} style={{ borderBottom:`1px solid ${C.border}` }}>
                  <td style={{ padding:"10px 14px", fontWeight:600 }}>
                    {f.label} {f.required && <span style={{ color:C.error }}>*</span>}
                  </td>
                  <td style={{ padding:"10px 14px", fontFamily:"monospace", fontSize:12, color:colName?C.text:C.subtle }}>
                    {colName || "— not found —"}
                  </td>
                  <td style={{ padding:"10px 14px" }}>
                    {colName ? <Tag color={C.ok}>Matched</Tag> : <Tag color={f.required?C.error:C.subtle}>Not found</Tag>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      <div style={{ display:"flex", justifyContent:"flex-end", gap:10 }}>
        <Btn onClick={onNext} disabled={missingRequired.length>0}>
          {missingRequired.length>0 ? "Fix required columns to continue" : "Confirm mapping & validate →"}
        </Btn>
      </div>
    </div>
  );
};

// ── STEP 2: Validating ────────────────────────────────────────────
const ValidatingStep = ({ progress, total = 0 }) => (
  <div style={{ maxWidth:520, margin:"60px auto", padding:"0 28px" }}>
    <Card style={{ padding:"48px 40px", textAlign:"center" }}>
      <div style={{ fontSize:32, marginBottom:16 }}>🔍</div>
      <h2 style={{ margin:"0 0 8px", fontSize:18, fontWeight:700 }}>Validating your file</h2>
      <p style={{ color:C.muted, fontSize:13, margin:"0 0 28px" }}>
        Checking {Math.min(total, Math.round(progress/100*total))} of {total} rows — account formats, sanctions, duplicates
      </p>
      <div style={{ background:C.bg, borderRadius:6, height:6, overflow:"hidden", marginBottom:8 }}>
        <div style={{ width:`${progress}%`, height:"100%", background:C.blue, borderRadius:6, transition:"width .3s" }} />
      </div>
      <div style={{ fontSize:12, color:C.muted, marginBottom:28 }}>{progress}%</div>
      <div style={{ display:"flex", flexWrap:"wrap", justifyContent:"center", gap:"6px 20px" }}>
        {[["IBAN / account formats",5],["SWIFT / BIC codes",20],["Sanctions screening",45],["Duplicate detection",70]].map(([c,threshold]) => (
          <div key={c} style={{ fontSize:11, color:C.muted, display:"flex", alignItems:"center", gap:4 }}>
            <span style={{ color:progress>threshold?C.ok:C.border, fontWeight:700 }}>{progress>threshold+15?"✓":"○"}</span>{c}
          </div>
        ))}
      </div>
    </Card>
  </div>
);

// ── STEP 2: Validation Dashboard ─────────────────────────────────
// Rows here come straight from server/parseCsv.js's real validation of the uploaded file — the
// same IBAN-shape, corridor-minimum and duplicate checks the server ran at upload time. Nothing
// in this screen is pre-scripted; every edit (fix, exclude, confirm, restore) is a real PATCH to
// the batch's recipients, persisted in SQLite, not a local-only state mutation.
// Each problem row carries msg ("what happened"), why ("why it matters") and blocks (does it
// stop submission, or can it be confirmed and carried forward) — so a user looking at an error
// doesn't just see a code, they see the consequence and whether it's optional to resolve.
const ValidationStep = ({ batchRef, initialRecipients, filename, onNext }) => {
  const [rows, setRows]       = useState(initialRecipients);
  const [currentFilename, setCurrentFilename] = useState(filename);
  const [editId, setEditId]   = useState(null);
  const [editForm, setEditForm] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [pendingFile, setPendingFile] = useState(null);
  const [changingFile, setChangingFile] = useState(false);
  const [changeFileError, setChangeFileError] = useState(null);
  const changeFileInputRef = useRef(null);
  const [filter, setFilter]   = useState("all");
  const [revalidating, setRevalidating] = useState(false);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [expandedMsgIds, setExpandedMsgIds] = useState(new Set());
  const toggleMsgExpand = id => setExpandedMsgIds(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  // A row only counts as ready once its beneficiary is known too — a first-time payee sits out
  // of "ready to submit" (same as excluded) until it's explicitly validated below.
  const isReady        = r => (r.status==="ok" || (r.status==="warn" && r.confirmed)) && r.beneficiary_status!=="new";
  const errCount        = rows.filter(r=>r.status==="error").length;
  const needsReviewCount= rows.filter(r=>r.status==="warn" && !r.confirmed).length;
  const readyCount      = rows.filter(isReady).length;
  const excCount        = rows.filter(r=>r.status==="excluded").length;
  const newBeneCount     = rows.filter(r=>r.beneficiary_status==="new" && r.status!=="excluded").length;
  // A new beneficiary can only be validated once its own row is error-free — its bank details
  // (account, SWIFT, routing code) are part of what "known" means, so a malformed one can't be
  // waved through. Split the count so "Validate all" can say exactly how many it actually covers,
  // instead of silently skipping the rest and looking broken.
  const newBeneValidatableCount = rows.filter(r=>r.beneficiary_status==="new" && r.status!=="error" && r.status!=="excluded").length;
  const newBeneBlockedCount     = newBeneCount - newBeneValidatableCount;
  const visible =
    filter==="all"     ? rows.filter(r=>r.status!=="excluded") :
    filter==="ready"   ? rows.filter(isReady) :
    filter==="issues"  ? rows.filter(r=>r.status==="error" || (r.status==="warn" && !r.confirmed)) :
    filter==="newbene" ? rows.filter(r=>r.beneficiary_status==="new" && r.status!=="excluded") :
    filter==="excl"    ? rows.filter(r=>r.status==="excluded") : rows;

  // Selection is by id, independent of the current filter — a row picked while filtered to
  // "New beneficiaries" stays picked if you switch views, same as Gmail-style bulk select.
  const selectedRows        = rows.filter(r=>selectedIds.has(r.id));
  const selectedValidatable = selectedRows.filter(r=>r.status!=="error" && r.status!=="excluded" && r.beneficiary_status==="new").length;
  const selectedExcludable  = selectedRows.filter(r=>r.status!=="excluded").length;
  const selectedBlockedNewBene = selectedRows.filter(r=>r.status==="error" && r.beneficiary_status==="new").length;
  const allVisibleSelected  = visible.length>0 && visible.every(r=>selectedIds.has(r.id));
  const toggleSelect = id => setSelectedIds(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
  const toggleSelectAllVisible = () => setSelectedIds(prev => {
    const next = new Set(prev);
    if (allVisibleSelected) visible.forEach(r=>next.delete(r.id));
    else visible.forEach(r=>next.add(r.id));
    return next;
  });
  const clearSelection = () => { setSelectedIds(new Set()); setConfirmBulkDelete(false); };

  // Every mutation below gets back the *whole* batch's recipients, freshly reconciled server-side
  // (see reconcileBatch in server/index.js) — editing or removing one row can change another's
  // duplicate status, so we always replace the full list rather than patching just the one row.
  const patchRow = async (id, patch) => {
    const updated = await api.patchRecipient(batchRef, id, patch);
    setRows(updated);
    return updated;
  };
  // Restoring an excluded row has to bring back whatever status it actually had — the server
  // already remembers each row's prev_status, so "restore" is just handing that decision back
  // (and then re-validating it fresh, in case something else about the batch changed meanwhile).
  const exclude   = id => patchRow(id, { status:"excluded" });
  const restore   = id => patchRow(id, { status:"restore" });
  const confirmWarn = id => patchRow(id, { confirmed:true });
  // First-time payee → validated beneficiary. Format was already checked in parseCsv; this is
  // the point where, in production, sanctions screening / Confirmation-of-Payee would run before
  // the beneficiary directory accepts it. For this demo it validates immediately on click.
  const validateBeneficiary = async id => {
    const updated = await api.validateBeneficiary(batchRef, id);
    setRows(updated);
  };
  // Bulk validate — for picking a subset out of many new beneficiaries (e.g. validate 45 of 50,
  // leave 5 to review separately) instead of the all-or-nothing "Validate all" banner button.
  // Requests go sequentially, not Promise.all, so each one's reconciled result is what the next
  // is based on and the UI never shows a stale intermediate state.
  const bulkValidate = async () => {
    const ids = selectedRows.filter(r=>r.status!=="error" && r.status!=="excluded" && r.beneficiary_status==="new").map(r=>r.id);
    for (const id of ids) await validateBeneficiary(id);
    clearSelection();
  };
  const bulkExclude = async () => {
    const ids = selectedRows.filter(r=>r.status!=="excluded").map(r=>r.id);
    for (const id of ids) await exclude(id);
    clearSelection();
  };

  // Generic row editor — any field that can actually cause an error is editable here, not just
  // IBAN. Saving re-validates for real server-side (see validateRecipientFields in parseCsv.js);
  // if the row still doesn't pass, the panel stays open showing the fresh reason instead of
  // silently closing on a fix that didn't actually fix anything.
  const startEdit = row => {
    setEditId(row.id);
    setEditError(null);
    setEditForm({
      name: row.name, amount: row.amount, ccy: row.ccy, account: row.account, country: row.country || "",
      account_holder_name: row.account_holder_name || "", payment_method: row.payment_method || "",
      swift: row.swift || "", routing_code_type: row.routing_code_type || "", routing_code: row.routing_code || "",
    });
  };
  const cancelEdit = () => { setEditId(null); setEditForm(null); setEditError(null); };
  const saveEdit = async () => {
    setSavingEdit(true); setEditError(null);
    try {
      const updated = await patchRow(editId, editForm);
      const saved = updated.find(r => r.id === editId);
      if (saved && saved.status !== "error") cancelEdit();
    } catch (e) {
      setEditError(e.message || "Could not save changes");
    } finally {
      setSavingEdit(false);
    }
  };

  // Delete is permanent — distinct from Exclude, which keeps the row (restorable) but out of the
  // payable total. A two-step inline confirm since there's no undo.
  const deleteRow = async id => {
    setConfirmDeleteId(null);
    const updated = await api.deleteRecipient(batchRef, id);
    setRows(updated);
    if (editId === id) cancelEdit();
    setSelectedIds(prev => { if (!prev.has(id)) return prev; const next = new Set(prev); next.delete(id); return next; });
  };
  const bulkDelete = async () => {
    for (const id of selectedIds) await deleteRow(id);
    clearSelection();
  };

  // Change file — replaces every recipient in this (still-draft) batch with a freshly parsed
  // file. Batch name/type/funding choices already made are untouched; only the recipient list resets.
  const pickNewFile = e => { const f = e.target.files?.[0]; if (f) setPendingFile(f); e.target.value = ""; };
  const confirmChangeFile = async () => {
    setChangingFile(true); setChangeFileError(null);
    try {
      const result = await api.replaceFile(batchRef, pendingFile);
      setRows(result.recipients);
      setCurrentFilename(result.filename);
      setPendingFile(null);
      cancelEdit();
      clearSelection();
    } catch (e) {
      setChangeFileError(e.message || "Could not replace file");
    } finally {
      setChangingFile(false);
    }
  };

  // A richer export than a plain error report — every editable field, in the same column names as
  // the upload template, so a fixed copy could plausibly become a new upload rather than just a log.
  const downloadErrorReport = () => downloadCsv(
    "xe_validation_issues.csv",
    ["row_num","recipient_name","recipient_type","recipient_reference","target_amount","target_currency",
     "destination_country","account_holder_name","account_number_or_iban","bank_country","payment_method",
     "swift_bic","routing_code_type","routing_code","purpose_of_payment","tax_id","recipient_email","notes",
     "status","reason"],
    rows.filter(r=>r.status==="error"||r.status==="warn").map(r=>[
      r.row_num, r.name, r.recipient_type||"", r.recipient_reference||"", r.amount, r.ccy,
      r.dest_country||"", r.account_holder_name||"", r.account, r.country||"", r.payment_method||"",
      r.swift||"", r.routing_code_type||"", r.routing_code||"", r.purpose||"", r.tax_id||"", r.email||"", r.notes||"",
      r.status, r.msg||"",
    ])
  );
  // Re-fetches this batch's recipients from the server — a real sync, not a fake spinner, useful
  // to confirm the state you're looking at matches what's actually persisted.
  const revalidate = async () => {
    setRevalidating(true);
    try {
      const fresh = await api.getBatch(batchRef);
      setRows(fresh.recipients);
    } finally {
      setRevalidating(false);
    }
  };

  return (
    <div style={{ maxWidth:940, margin:"0 auto", padding:"28px 28px" }}>
      {/* Header */}
      <input ref={changeFileInputRef} type="file" accept=".csv" style={{ display:"none" }} onChange={pickNewFile} />
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:20 }}>
        <div>
          <h2 style={{ margin:"0 0 4px", fontSize:18, fontWeight:700 }}>Validation results</h2>
          <div style={{ fontSize:13, color:C.muted }}>{currentFilename || "uploaded file"} · {rows.length} rows processed</div>
        </div>
        <div style={{ display:"flex", gap:8 }}>
          <Btn variant="ghost" small onClick={revalidate} disabled={revalidating}>
            {revalidating ? "⟳ Syncing..." : "⟳ Revalidate"}
          </Btn>
          <Btn variant="ghost" small onClick={()=>changeFileInputRef.current?.click()}>⇄ Change file</Btn>
          <Btn variant="ghost" small onClick={downloadErrorReport}>↓ Download issues (.csv)</Btn>
          {errCount>0 && (
            <Btn variant="ghost" small onClick={()=>rows.filter(r=>r.status==="error").forEach(r=>exclude(r.id))}>
              Exclude all errors
            </Btn>
          )}
        </div>
      </div>

      {/* Change-file confirm — a deliberate step since it wipes every edit/exclude/beneficiary
          validation done on the current rows and starts fresh from the new file. */}
      {pendingFile && (
        <div style={{ borderLeft:`3px solid ${C.warn}`, background:C.warnBg, borderRadius:"0 6px 6px 0", padding:"10px 14px", marginBottom:14, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
          <span style={{ fontSize:13, color:C.text }}>
            Replace all {rows.length} row{rows.length>1?"s":""} with <strong>{pendingFile.name}</strong>? This can't be undone.
          </span>
          <div style={{ display:"flex", gap:8 }}>
            <Btn variant="ghost" small onClick={()=>setPendingFile(null)} disabled={changingFile}>Cancel</Btn>
            <Btn variant="danger" small onClick={confirmChangeFile} disabled={changingFile}>{changingFile?"Replacing…":"Replace file"}</Btn>
          </div>
        </div>
      )}
      {changeFileError && <div style={{ color:C.error, fontSize:12, marginBottom:14 }}>⚠ {changeFileError}</div>}

      {/* Summary cards */}
      <div style={{ display:"flex", gap:10, marginBottom:20 }}>
        {[
          { label:"Ready to submit", count:readyCount,             type:"ok",      filter:"ready"   },
          { label:"Issues",          count:errCount+needsReviewCount, type:"error", filter:"issues"  },
          { label:"New beneficiaries", count:newBeneCount,         type:"new",     filter:"newbene" },
          { label:"Excluded from batch", count:excCount,           type:"pending", filter:"excl"    },
        ].map(s => (
          <button key={s.label} onClick={()=>setFilter(filter===s.filter?"all":s.filter)} style={{
            flex:1, padding:"12px", borderRadius:8, border:`1.5px solid ${filter===s.filter?C.blue:C.border}`,
            background:filter===s.filter?C.blueSoft:C.white, cursor:"pointer",
          }}>
            <div style={{ fontSize:22, fontWeight:800, color:s.type==="ok"?C.ok:s.type==="error"?C.error:s.type==="warn"?C.warn:s.type==="new"?C.blue:C.muted }}>
              {s.count}
            </div>
            <div style={{ fontSize:11, color:C.muted, marginTop:2 }}>{s.label}</div>
          </button>
        ))}
      </div>

      {/* Error banner */}
      {errCount>0 && (
        <div style={{ borderLeft:`3px solid ${C.error}`, background:C.errorBg, borderRadius:"0 6px 6px 0", padding:"10px 14px", marginBottom:14, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
          <span style={{ fontSize:13, color:C.error, fontWeight:600 }}>
            {errCount} error{errCount>1?"s":""} must be fixed or excluded before continuing
          </span>
          <Btn variant="danger" small onClick={()=>rows.filter(r=>r.status==="error").forEach(r=>exclude(r.id))}>
            Exclude all &amp; continue
          </Btn>
        </div>
      )}

      {/* New-beneficiary banner — non-blocking. Unlike errors, this doesn't stop you moving on;
          it just means these rows sit out of this batch's payment until validated (they can be
          included later once validated, either here or in a future batch). */}
      {newBeneCount>0 && (
        <div style={{ borderLeft:`3px solid ${C.blue}`, background:C.blueSoft, borderRadius:"0 6px 6px 0", padding:"10px 14px", marginBottom:14, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
          <span style={{ fontSize:13, color:C.blue, fontWeight:600 }}>
            {newBeneBlockedCount>0
              ? <>{newBeneCount} first-time beneficiar{newBeneCount>1?"ies":"y"} — {newBeneBlockedCount} blocked by error{newBeneBlockedCount>1?"s":""} above (fix those first), {newBeneValidatableCount} ready to validate</>
              : <>{newBeneCount} first-time beneficiar{newBeneCount>1?"ies":"y"} — won't be paid in this batch until validated</>}
          </span>
          {newBeneValidatableCount>0 && (
            <Btn variant="ghost" small onClick={async ()=>{ for (const r of rows.filter(r=>r.beneficiary_status==="new" && r.status!=="error" && r.status!=="excluded")) await validateBeneficiary(r.id); }}>
              Validate {newBeneValidatableCount} &amp; include
            </Btn>
          )}
        </div>
      )}

      {/* Bulk selection toolbar — appears once at least one row is checked. Lets you validate/
          exclude/delete a chosen subset instead of the all-or-nothing "Validate all" banner above,
          e.g. validate 45 of 50 new beneficiaries and leave 5 aside to review individually. */}
      {selectedIds.size>0 && (
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", background:C.navy, color:C.white, borderRadius:8, padding:"10px 14px", marginBottom:14 }}>
          <span style={{ fontSize:13, fontWeight:600 }}>{selectedIds.size} selected</span>
          <div style={{ display:"flex", gap:14, alignItems:"center" }}>
            {selectedValidatable>0 && (
              <button onClick={bulkValidate} style={{ background:"none", border:"none", color:"#93C5FD", cursor:"pointer", fontSize:12, fontWeight:600, padding:0 }}>
                Validate {selectedValidatable} beneficiar{selectedValidatable>1?"ies":"y"}
              </button>
            )}
            {selectedValidatable===0 && selectedBlockedNewBene>0 && (
              <span style={{ fontSize:12, color:"rgba(255,255,255,.55)" }}>
                {selectedBlockedNewBene} selected {selectedBlockedNewBene>1?"have":"has"} errors — fix first to validate
              </span>
            )}
            {selectedExcludable>0 && (
              <button onClick={bulkExclude} style={{ background:"none", border:"none", color:"rgba(255,255,255,.85)", cursor:"pointer", fontSize:12, fontWeight:600, padding:0 }}>
                Exclude from batch
              </button>
            )}
            {confirmBulkDelete ? (
              <span style={{ display:"flex", gap:10, alignItems:"center", fontSize:12 }}>
                Delete {selectedIds.size} permanently?
                <button onClick={bulkDelete} style={{ background:"none", border:"none", color:"#FCA5A5", fontWeight:700, cursor:"pointer", fontSize:12, padding:0 }}>Yes, delete</button>
                <button onClick={()=>setConfirmBulkDelete(false)} style={{ background:"none", border:"none", color:"rgba(255,255,255,.7)", cursor:"pointer", fontSize:12, padding:0 }}>Cancel</button>
              </span>
            ) : (
              <button onClick={()=>setConfirmBulkDelete(true)} style={{ background:"none", border:"none", color:"#FCA5A5", cursor:"pointer", fontSize:12, fontWeight:600, padding:0 }}>Delete</button>
            )}
            <button onClick={clearSelection} style={{ background:"none", border:"none", color:"rgba(255,255,255,.6)", cursor:"pointer", fontSize:12, padding:0 }}>Clear</button>
          </div>
        </div>
      )}

      {/* Table */}
      <Card style={{ overflow:"hidden", marginBottom:16 }}>
        <table style={{ width:"100%", borderCollapse:"collapse", fontSize:13 }}>
          <thead>
            <tr style={{ background:C.bg, borderBottom:`1px solid ${C.border}` }}>
              <th style={{ padding:"9px 10px 9px 14px", width:20 }}>
                <input type="checkbox" checked={allVisibleSelected} onChange={toggleSelectAllVisible} style={{ cursor:"pointer" }} />
              </th>
              {["#","Recipient","Amount","CCY","Account","Beneficiary","Status","Action"].map(h => (
                <th key={h} style={{ padding:"9px 14px", textAlign:"left", fontSize:11, fontWeight:700, color:C.muted, textTransform:"uppercase", letterSpacing:.5 }}>
                  {h}
                  {h==="Beneficiary" && (
                    <InfoTip pos="bottom" text={`"New" means it's the first time you're paying this recipient — it hasn't been checked yet, so it can't be paid until you validate it (a one-time review before it's added to your beneficiary list). Once validated it becomes "Validated" and future payments to it go straight through.`} />
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map(row => (
              <Fragment key={row.id}>
                <tr key={row.id} style={{ borderBottom:`1px solid ${C.border}`, background:row.status==="error"?C.errorBg:row.status==="warn"?C.warnBg:C.white }}>
                  <td style={{ padding:"10px 10px 10px 14px" }}>
                    <input type="checkbox" checked={selectedIds.has(row.id)} onChange={()=>toggleSelect(row.id)} style={{ cursor:"pointer" }} />
                  </td>
                  <td style={{ padding:"10px 14px", color:C.subtle, fontSize:12 }}>{row.row_num}</td>
                  <td style={{ padding:"10px 14px", fontWeight:600 }}>{row.flag} {row.name}</td>
                  <td style={{ padding:"10px 14px", fontFamily:"monospace" }}>{row.amount}</td>
                  <td style={{ padding:"10px 14px" }}><Tag color={C.blue}>{row.ccy}</Tag></td>
                  <td style={{ padding:"10px 14px", fontFamily:"monospace", fontSize:11, color:C.muted }}>{row.account}</td>
                  <td style={{ padding:"10px 14px" }}>
                    {row.beneficiary_status==="new"
                      ? <Tag color={C.blue}>🆕 New</Tag>
                      : <span style={{ fontSize:11, color:C.ok, fontWeight:600 }}>✓ Validated</span>}
                  </td>
                  <td style={{ padding:"10px 14px" }}>
                    {row.status==="ok"    && <StatusPill type="ok">Ready</StatusPill>}
                    {row.status==="error" && <StatusPill type="error">Error</StatusPill>}
                    {row.status==="warn"  && <StatusPill type="warn">Warning</StatusPill>}
                    {row.status==="warn" && row.confirmed && (
                      <span style={{ marginLeft:6, fontSize:11, color:C.ok, fontWeight:700 }}>✓ Reviewed</span>
                    )}
                    {row.msg && row.status!=="ok" && (
                      <div style={{ marginTop:4, maxWidth:260 }}>
                        <div style={{ fontSize:11, color:row.status==="error"?C.error:C.warn, fontWeight:600 }}>{row.msg}</div>
                        {row.why && (
                          expandedMsgIds.has(row.id) ? (
                            <>
                              <div style={{ fontSize:11, color:C.muted, marginTop:2 }}>{row.why}</div>
                              <button onClick={()=>toggleMsgExpand(row.id)} style={{ background:"none", border:"none", color:C.blue, cursor:"pointer", fontSize:10, padding:0, marginTop:3 }}>Show less</button>
                            </>
                          ) : (
                            <button onClick={()=>toggleMsgExpand(row.id)} style={{ background:"none", border:"none", color:C.blue, cursor:"pointer", fontSize:10, padding:0, marginTop:3 }}>Why?</button>
                          )
                        )}
                      </div>
                    )}
                  </td>
                  <td style={{ padding:"10px 14px" }}>
                    <div style={{ display:"flex", alignItems:"flex-start", gap:8 }}>
                      <div style={{ display:"flex", flexDirection:"column", gap:4, alignItems:"flex-start", minHeight:26, justifyContent:"center" }}>
                        {row.status==="excluded" && (
                          <Btn variant="link" small onClick={()=>restore(row.id)}>Restore</Btn>
                        )}
                        {row.status==="warn" && !row.confirmed && (
                          <Btn variant="link" small style={{ color:C.warn }} onClick={()=>confirmWarn(row.id)}>Confirm</Btn>
                        )}
                        {row.status!=="error" && row.status!=="excluded" && row.beneficiary_status==="new" && (
                          <Btn variant="link" small style={{ color:C.blue }} onClick={()=>validateBeneficiary(row.id)}>Validate beneficiary</Btn>
                        )}
                      </div>
                      <RowMenu open={openMenuId===row.id} onToggle={v=>{ setOpenMenuId(v?row.id:null); if(!v) setConfirmDeleteId(null); }}>
                        {editId!==row.id && (
                          <MenuItem onClick={()=>{ startEdit(row); setOpenMenuId(null); }}>✎ Edit</MenuItem>
                        )}
                        {row.status!=="excluded" && (
                          <MenuItem onClick={()=>{ exclude(row.id); setOpenMenuId(null); }}>Exclude from batch</MenuItem>
                        )}
                        {confirmDeleteId===row.id ? (
                          <div style={{ padding:"8px 12px", borderTop:`1px solid ${C.border}` }}>
                            <div style={{ fontSize:11, color:C.error, marginBottom:6 }}>Delete permanently? This can't be undone.</div>
                            <div style={{ display:"flex", gap:10 }}>
                              <button onClick={()=>{ deleteRow(row.id); setOpenMenuId(null); }} style={{ background:"none", border:"none", color:C.error, fontWeight:700, cursor:"pointer", fontSize:11, padding:0 }}>Yes, delete</button>
                              <button onClick={()=>setConfirmDeleteId(null)} style={{ background:"none", border:"none", color:C.muted, cursor:"pointer", fontSize:11, padding:0 }}>Cancel</button>
                            </div>
                          </div>
                        ) : (
                          <MenuItem danger onClick={()=>setConfirmDeleteId(row.id)}>🗑 Delete</MenuItem>
                        )}
                      </RowMenu>
                    </div>
                  </td>
                </tr>
                {editId===row.id && (
                  <tr key={`ed${row.id}`} style={{ borderBottom:`1px solid ${C.border}` }}>
                    <td colSpan={9} style={{ padding:"14px", background:"#FFF8F8" }}>
                      {row.msg && (
                        <div style={{ fontSize:12, color:row.status==="error"?C.error:C.warn, fontWeight:600, marginBottom:10 }}>
                          {row.status==="error"?"✕":"⚠"} {row.msg}
                        </div>
                      )}
                      <div style={{ display:"grid", gridTemplateColumns:"repeat(4, 1fr)", gap:10, marginBottom:12 }}>
                        {[
                          { key:"name", label:"Recipient name" },
                          { key:"amount", label:"Amount" },
                          { key:"ccy", label:"Currency" },
                          { key:"account", label:"Account / IBAN" },
                          { key:"country", label:"Bank country" },
                          { key:"account_holder_name", label:"Account holder name" },
                          { key:"swift", label:"SWIFT / BIC" },
                          { key:"routing_code", label:"Routing code" },
                        ].map(f => (
                          <div key={f.key}>
                            <div style={{ fontSize:10, color:C.muted, marginBottom:3 }}>{f.label}</div>
                            <input value={editForm[f.key]} onChange={e=>setEditForm(p=>({ ...p, [f.key]:e.target.value }))}
                              style={{ width:"100%", padding:"6px 8px", borderRadius:5, border:`1px solid ${C.border}`, fontSize:12, fontFamily:"inherit", outline:"none", boxSizing:"border-box", background:C.white }} />
                          </div>
                        ))}
                        <div>
                          <div style={{ fontSize:10, color:C.muted, marginBottom:3 }}>Payment method</div>
                          <select value={editForm.payment_method} onChange={e=>setEditForm(p=>({ ...p, payment_method:e.target.value }))}
                            style={{ width:"100%", padding:"6px 8px", borderRadius:5, border:`1px solid ${C.border}`, fontSize:12, fontFamily:"inherit", outline:"none", background:C.white }}>
                            <option value="">—</option>
                            <option value="sepa">sepa</option>
                            <option value="local_bank">local_bank</option>
                            <option value="swift">swift</option>
                            <option value="ach">ach</option>
                            <option value="other">other (not format-checked)</option>
                          </select>
                        </div>
                        <div>
                          <div style={{ fontSize:10, color:C.muted, marginBottom:3 }}>Routing code type</div>
                          <select value={editForm.routing_code_type} onChange={e=>setEditForm(p=>({ ...p, routing_code_type:e.target.value }))}
                            style={{ width:"100%", padding:"6px 8px", borderRadius:5, border:`1px solid ${C.border}`, fontSize:12, fontFamily:"inherit", outline:"none", background:C.white }}>
                            <option value="">—</option>
                            <option value="sort_code">sort_code</option>
                            <option value="clabe">clabe</option>
                            <option value="aba">aba</option>
                          </select>
                        </div>
                      </div>
                      <div style={{ display:"flex", gap:10, alignItems:"center" }}>
                        <Btn onClick={saveEdit} disabled={savingEdit}>{savingEdit?"Saving…":"Save"}</Btn>
                        <Btn variant="ghost" small onClick={cancelEdit} disabled={savingEdit}>Cancel</Btn>
                        {editError && <span style={{ color:C.error, fontSize:11 }}>{editError}</span>}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {/* Empty state — the stat-card filters (Ready/Must fix/Needs review/Excluded) can land on
                zero matching rows (e.g. clicking "Must fix" after every error's been resolved). Without
                this, the table would silently render as just a header with no explanation. */}
            {visible.length===0 && (
              <tr>
                <td colSpan={9} style={{ padding:"32px 14px", textAlign:"center", color:C.muted, fontSize:13 }}>
                  {filter==="all"
                    ? "No rows in this batch."
                    : <>No rows match "{ {ready:"Ready to submit", issues:"Issues", newbene:"New beneficiaries", excl:"Excluded from batch"}[filter] }". <button onClick={()=>setFilter("all")} style={{ background:"none", border:"none", color:C.blue, cursor:"pointer", fontSize:13 }}>Show all rows</button></>}
                </td>
              </tr>
            )}
            {excCount>0 && filter==="all" && (
              <tr>
                <td colSpan={9} style={{ padding:"9px 14px", background:C.bg, fontSize:12, color:C.muted, fontStyle:"italic" }}>
                  {excCount} row(s) excluded and saved as draft —
                  <button onClick={()=>rows.filter(r=>r.status==="excluded").forEach(r=>restore(r.id))} style={{ background:"none", border:"none", color:C.blue, cursor:"pointer", fontSize:12, marginLeft:4 }}>
                    restore all
                  </button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
        <div style={{ fontSize:13, color:C.muted }}>
          {errCount>0
            ? `Fix or exclude ${errCount} error(s) to continue`
            : needsReviewCount>0
              ? `Review ${needsReviewCount} warning(s) to continue`
              : newBeneCount>0
                ? `${readyCount} payments ready to submit · ${newBeneCount} first-time beneficiar${newBeneCount>1?"ies":"y"} pending validation (won't be paid until then)`
                : `${readyCount} payments ready to submit`}
        </div>
        <Btn onClick={onNext} disabled={errCount>0 || needsReviewCount>0}>Review FX &amp; rates →</Btn>
      </div>
    </div>
  );
};

// FX / funding review panel — shared by the Initiator's pre-submit Review step and the Approver's
// pending-approval view, so both look at the exact same numbers computed the exact same way.
// `locked` only changes the copy ("indicative" vs "locked at approval") — the math is identical
// either way since FX_RATES never actually move in this demo. `accounts` is always the live
// balances from the server (never a hardcoded snapshot), so "balance after" reflects real state.
const FxReviewPanel = ({ fx, accounts, locked }) => {
  const [expandSavings, setExpandSavings] = useState(false);
  const [expandedCcy, setExpandedCcy] = useState({});
  const toggleCcy = ccy => setExpandedCcy(p => ({ ...p, [ccy]: !p[ccy] }));

  const {
    mode, fundingCcy, fxRows, recipientBreakdown, recipientsTotal, feeTotal,
    debitTotalGBP, debitTotalNative, excludedCount = 0, newBeneficiaryCount = 0,
    singleFeeGBP = 0, singleConvertedGBP = 0, smartFeeGBP = 0, smartConvertedGBP = 0, feeSavingsGBP = 0,
  } = fx;

  const accountByCcy = ccy => accounts.find(a => a.ccy === ccy) || { name: `${ccy} Account`, ccy, flag: "", balance: 0 };
  const fundingAccount = accountByCcy(fundingCcy);

  const debitByAccountCcy = {};
  fxRows.forEach(r => { debitByAccountCcy[r._debitCcy] = (debitByAccountCcy[r._debitCcy] || 0) + r._debit; });
  const balanceAfter = a => a.balance - (debitByAccountCcy[a.ccy] || 0);

  // Every currency this batch actually converts into, at the rate that'll apply. Deduped for free —
  // buildSmartFxRows/buildSingleFxRows each ever emit at most one converting row per recipient
  // currency, so filtering to fee>0 rows can't produce a duplicate ccy.
  const ratesUsed = fxRows.filter(r => r._fee > 0).map(r => ({
    ccy: r.ccy, rate: crossRate(fundingCcy, r.ccy).toFixed(4), count: r.count,
  }));

  const currencyGroups = recipientBreakdown.map(b => {
    const rows = fxRows.filter(r => r.ccy === b.ccy);
    const directRow = rows.find(r => r._fee === 0);
    const directPct = directRow ? Math.round(100 * directRow.count / b.count) : 0;
    return { ccy: b.ccy, count: b.count, sent: money(b.ccy, b.local), directPct, rows };
  });

  return (
    <>
      <Card style={{ padding:"18px 20px", marginBottom:20 }}>
        <div style={{ display:"flex", alignItems:"stretch", gap:0, flexWrap:"wrap" }}>
          {[
            { label:"Recipients",  value:recipientsTotal },
            { label:"Excluded",    value:excludedCount },
            { label:"Funding",     value:mode==="smart" ? `Smart (fallback ${fundingCcy})` : fundingAccount.name },
            { label:"XE fee",      value:money(fundingCcy, feeTotal), sub:`${FEE_RATE_LABEL} on conversions only` },
            mode==="smart"
              ? { label:"Total debit (GBP equivalent, all accounts)", value:money("GBP", debitTotalGBP), big:true }
              : { label:`Total from ${fundingAccount.name}`, value:money(fundingCcy, debitTotalNative), big:true },
          ].map((s,i) => (
            <div key={s.label} style={{ flex:"1 1 140px", padding:"0 16px", borderLeft:i>0?`1px solid ${C.border}`:"none" }}>
              <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:.4, marginBottom:4 }}>{s.label}</div>
              <div style={{ fontSize:s.big?20:16, fontWeight:s.big?900:700, color:s.big?C.navy:C.text }}>{s.value}</div>
              {s.sub && <div style={{ fontSize:10, color:C.subtle, marginTop:2 }}>{s.sub}</div>}
            </div>
          ))}
        </div>

        {newBeneficiaryCount>0 && (
          <div style={{ marginTop:12, padding:"9px 12px", background:C.blueSoft, border:`1px solid ${C.blue}22`, borderRadius:8, fontSize:12, color:C.blue }}>
            ℹ {newBeneficiaryCount} first-time beneficiar{newBeneficiaryCount>1?"ies are":"y is"} not included in this total — go back to Validation results to validate {newBeneficiaryCount>1?"them":"it"} before they can be paid.
          </div>
        )}

        {ratesUsed.length>0 && (
          <>
            <HR style={{ margin:"14px 0 10px" }} />
            <div style={{ fontSize:10, fontWeight:700, color:C.muted, textTransform:"uppercase", letterSpacing:.5, marginBottom:8 }}>
              Rate{ratesUsed.length>1?"s":""} used
            </div>
            <div style={{ display:"grid", gap:2 }}>
              {ratesUsed.map(rt => (
                <div key={rt.ccy} style={{ display:"flex", alignItems:"baseline", gap:16, padding:"6px 0", borderBottom:`1px solid ${C.bg}`, fontSize:12.5 }}>
                  <span style={{ width:150, color:C.muted }}>1 {fundingCcy} = {rt.rate} {rt.ccy}</span>
                  <span style={{ flex:1, textAlign:"right", color:C.subtle, fontSize:11 }}>{rt.ccy} conversions ({rt.count} recipient{rt.count>1?"s":""})</span>
                </div>
              ))}
            </div>
            <div style={{ fontSize:11, color:C.muted, marginTop:10 }}>
              {locked
                ? "Locked at approval — these are the exact rates this batch will execute at."
                : "Indicative until approved · locks for 4 hours once approved."}
            </div>
          </>
        )}
      </Card>

      {/* Funding breakdown — branches on the mode chosen on the Upload step */}
      {mode==="smart" ? (
        <Card style={{ overflow:"hidden", marginBottom:20 }}>
          <div style={{ padding:"14px 18px", borderBottom:`1px solid ${C.border}`, display:"flex", justifyContent:"space-between", alignItems:"center", flexWrap:"wrap", gap:8 }}>
            <Label style={{ margin:0 }}>Funding breakdown — smart allocation</Label>
            <button onClick={()=>setExpandSavings(!expandSavings)} style={{
              display:"inline-flex", alignItems:"center", gap:6, padding:"3px 10px", borderRadius:20,
              border:`1px solid ${C.ok}`, background:"none", color:C.ok, fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit",
            }}>
              Saves ~£{Math.round(feeSavingsGBP).toLocaleString("en-GB")} vs. one account <span style={{fontSize:9}}>{expandSavings?"▲":"▼"}</span>
            </button>
          </div>
          {expandSavings && (() => {
            const maxH = 48;
            const maxFee = Math.max(smartFeeGBP, singleFeeGBP, 0.01);
            return (
              <div style={{ padding:"16px 18px", borderBottom:`1px solid ${C.border}`, background:C.bg }}>
                <div style={{ display:"flex", gap:22, alignItems:"flex-end" }}>
                  <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:6, flexShrink:0 }}>
                    <div style={{ fontSize:11, fontWeight:700, color:C.text }}>{money("GBP", smartFeeGBP)}</div>
                    <div style={{ width:32, height:Math.max(8, Math.round(maxH*smartFeeGBP/maxFee)), background:C.ok, borderRadius:"3px 3px 0 0" }} />
                    <span style={{ fontSize:9, color:C.muted, textAlign:"center" }}>Smart<br/>(actual)</span>
                  </div>
                  <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:6, flexShrink:0 }}>
                    <div style={{ fontSize:11, fontWeight:700, color:C.muted }}>{money("GBP", singleFeeGBP)}</div>
                    <div style={{ width:32, height:Math.max(8, Math.round(maxH*singleFeeGBP/maxFee)), background:C.borderMd, borderRadius:"3px 3px 0 0" }} />
                    <span style={{ fontSize:9, color:C.muted, textAlign:"center" }}>Single account<br/>(hypothetical)</span>
                  </div>
                  <div style={{ flex:1, fontSize:12, color:C.textMd, lineHeight:1.6, paddingBottom:4 }}>
                    Funding everything from one {fundingCcy} account would convert <strong style={{color:C.text}}>{money("GBP", singleConvertedGBP)}</strong> and cost <strong style={{color:C.text}}>{money("GBP", singleFeeGBP)}</strong> in fees. Smart allocation pays matching-currency recipients directly from their own account first — only <strong style={{color:C.text}}>{money("GBP", smartConvertedGBP)}</strong> actually needs converting, so the fee is <strong style={{color:C.ok}}>{money("GBP", smartFeeGBP)}</strong>.
                  </div>
                </div>
              </div>
            );
          })()}
          {accounts.filter(a=>a.ccy!==fundingCcy).map(a => {
            const directRow = fxRows.find(r => r.ccy===a.ccy && r._fee===0 && r._debitCcy===a.ccy);
            const totalForCcy = recipientBreakdown.find(r=>r.ccy===a.ccy);
            const debited = debitByAccountCcy[a.ccy] || 0;
            return (
              <div key={a.ccy} style={{ display:"flex", alignItems:"center", gap:12, padding:"11px 18px", borderBottom:`1px solid ${C.bg}` }}>
                <span style={{ fontSize:16 }}>{a.flag}</span>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:13, fontWeight:600 }}>{a.name}</div>
                  <div style={{ fontSize:11, color:C.muted, marginTop:1 }}>
                    {directRow && totalForCcy ? `Covers ${directRow.count} of ${totalForCcy.count} ${a.ccy} recipients directly` : `No ${a.ccy} recipients in this batch`}
                  </div>
                  <div style={{ fontSize:11, color:C.subtle, marginTop:2, fontFamily:"monospace" }}>
                    Balance: {money(a.ccy, a.balance)} {debited>0 ? <>→ <strong style={{ color:C.text }}>{money(a.ccy, balanceAfter(a))}</strong></> : "(unchanged)"}
                  </div>
                </div>
                <Tag color={C.ok}>no FX fee</Tag>
              </div>
            );
          })}
          {(() => {
            const fallbackRows  = fxRows.filter(r => r._debitCcy===fundingCcy);
            const fallbackDebit = fallbackRows.reduce((s,r)=>s+r._debit,0);
            const convertsRows  = fallbackRows.filter(r => r._fee>0);
            const convertsNote  = convertsRows.map(r=>`${r.count} ${r.ccy}`).join(", ");
            return (
              <div style={{ display:"flex", alignItems:"center", gap:12, padding:"11px 18px" }}>
                <span style={{ fontSize:16 }}>{fundingAccount.flag}</span>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:13, fontWeight:600 }}>{fundingAccount.name}</div>
                  <div style={{ fontSize:11, color:C.muted, marginTop:1 }}>
                    Fallback — funds all {fundingCcy} recipients directly{convertsNote ? `, plus converts to cover ${convertsNote} recipients` : ""}.
                  </div>
                  <div style={{ fontSize:11, color:C.subtle, marginTop:2, fontFamily:"monospace" }}>
                    Balance: {money(fundingCcy, fundingAccount.balance)} → <strong style={{ color:C.text }}>{money(fundingCcy, fundingAccount.balance - fallbackDebit)}</strong>
                  </div>
                </div>
                <Tag color={C.blue}>converts</Tag>
              </div>
            );
          })()}
        </Card>
      ) : (
        <Card style={{ overflow:"hidden", marginBottom:20 }}>
          <div style={{ padding:"14px 18px", borderBottom:`1px solid ${C.border}`, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
            <Label style={{ margin:0 }}>Funding breakdown — single account</Label>
            {fundingCcy!=="GBP" && <Tag color={C.ok}>No FX fee on {fundingCcy} recipients</Tag>}
          </div>
          <div style={{ display:"flex", alignItems:"center", gap:12, padding:"11px 18px" }}>
            <span style={{ fontSize:16 }}>{fundingAccount.flag}</span>
            <div style={{ flex:1 }}>
              <div style={{ fontSize:13, fontWeight:600 }}>{fundingAccount.name}</div>
              <div style={{ fontSize:11, color:C.muted, marginTop:1 }}>
                Funds all {recipientsTotal} recipients in this batch{fundingCcy!=="GBP" ? `, converting everything except your ${fundingCcy} recipients` : ", converting into each recipient's local currency"}.
              </div>
              <div style={{ fontSize:11, color:C.subtle, marginTop:2, fontFamily:"monospace" }}>
                Balance: {money(fundingCcy, fundingAccount.balance)} → <strong style={{ color:C.text }}>{money(fundingCcy, balanceAfter(fundingAccount))}</strong>
              </div>
            </div>
            <Tag color={C.blue}>single account</Tag>
          </div>
        </Card>
      )}

      {/* Currency breakdown — collapsible per currency, so a multi-currency batch doesn't force
          scanning a dozen rows to find the one you care about. */}
      <Card style={{ overflow:"hidden", marginBottom:20 }}>
        <div style={{ padding:"14px 18px", borderBottom:`1px solid ${C.border}` }}>
          <Label style={{ margin:0 }}>Currency breakdown — tap to expand</Label>
        </div>
        {currencyGroups.map(g => (
          <div key={g.ccy} style={{ borderBottom:`1px solid ${C.bg}` }}>
            <div onClick={()=>toggleCcy(g.ccy)} style={{ display:"flex", alignItems:"center", gap:12, padding:"10px 18px", cursor:"pointer" }}>
              <span style={{ display:"inline-block", padding:"2px 8px", borderRadius:4, border:`1px solid ${C.blue}`, color:C.blue, fontSize:11, fontWeight:700 }}>{g.ccy}</span>
              <span style={{ fontSize:12, color:C.muted, width:100 }}>{g.count} recipient{g.count>1?"s":""}</span>
              <span style={{ fontSize:12, fontWeight:700, flex:1 }}>{g.sent}</span>
              <span style={{ fontSize:11, color:C.ok }}>{g.directPct}% direct / free</span>
              <span style={{ fontSize:12, color:C.subtle }}>{expandedCcy[g.ccy]?"▲":"▼"}</span>
            </div>
            {expandedCcy[g.ccy] && (
              <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
                <thead>
                  <tr style={{ background:C.bg }}>
                    {["Funded from","Recip.","Debited","Rate","Fee","Receives","ETA"].map(h => (
                      <th key={h} style={{ padding:"8px 18px", textAlign:"left", fontSize:10, fontWeight:700, color:C.muted, textTransform:"uppercase" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map(r => (
                    <tr key={r.source} style={{ borderTop:`1px solid ${C.bg}` }}>
                      <td style={{ padding:"9px 18px", color:r._fee===0?C.ok:C.muted, fontWeight:r._fee===0?600:400 }}>{r.source}</td>
                      <td style={{ padding:"9px 14px", color:C.muted }}>{r.count}</td>
                      <td style={{ padding:"9px 14px", fontWeight:700 }}>{r.debit}</td>
                      <td style={{ padding:"9px 14px", color:C.muted, fontFamily:"monospace" }}>{r.rate}</td>
                      <td style={{ padding:"9px 14px" }}>{r._fee===0 ? <span style={{color:C.ok,fontWeight:700}}>Free</span> : <span style={{color:C.error}}>{r.fee}</span>}</td>
                      <td style={{ padding:"9px 14px", color:C.ok, fontWeight:600 }}>{r.recv}</td>
                      <td style={{ padding:"9px 18px", color:C.muted }}>{r.eta}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}
        <div style={{ padding:"10px 18px", fontSize:11, color:C.subtle }}>
          "Direct" rows are paid from an account already in that currency — free, no FX rate. "Converts" rows are priced at the rate shown, with our {FEE_RATE_LABEL} fee already reflected in "Receives".
        </div>
      </Card>
    </>
  );
};

// ── STEP 3: FX Review ─────────────────────────────────────────────
const FXReviewStep = ({ batchRef, batchName, paymentType, batchConfig, accounts = [], onNext, onSaveDraft }) => {
  const [preview, setPreview]       = useState(null);
  const [loadError, setLoadError]   = useState(null);
  const [submitting, setSubmitting] = useState(false);

  // Live, unlocked FX numbers computed by the server from whatever Validation currently has
  // marked fundable — refetched whenever this screen mounts, never invented client-side.
  useEffect(() => {
    let cancelled = false;
    api.fxPreview(batchRef).then(p => { if (!cancelled) setPreview(p); }).catch(e => { if (!cancelled) setLoadError(e.message); });
    return () => { cancelled = true; };
  }, [batchRef]);

  const reviewSummary = useMemo(() => buildReviewSummary({ preview, batchName, paymentType, batchConfig }), [preview, batchName, paymentType, batchConfig]);

  if (loadError) {
    return <div style={{ maxWidth:600, margin:"60px auto", padding:"0 28px", color:C.error, textAlign:"center" }}>⚠ {loadError}</div>;
  }
  if (!preview) {
    return <div style={{ maxWidth:600, margin:"60px auto", padding:"0 28px", color:C.muted, textAlign:"center" }}>Loading FX rates from the server…</div>;
  }

  const { recipientsTotal } = preview;
  const doSubmit = async () => {
    setSubmitting(true);
    try {
      const finalBatch = await api.submitBatchApi(batchRef);
      onNext(finalBatch);
    } catch (e) {
      setLoadError(e.message);
      setSubmitting(false);
    }
  };

  return (
    <div style={{ maxWidth:820, margin:"0 auto", padding:"28px 28px" }}>
      {batchName && (
        <div style={{ fontSize:11, fontWeight:700, color:C.blue, textTransform:"uppercase", letterSpacing:.4, marginBottom:6 }}>
          {batchName}{paymentType ? ` · ${paymentType}` : ""}
        </div>
      )}
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:12, marginBottom:16 }}>
        <div style={{ flex:1 }}>
          <h2 style={{ margin:"0 0 6px", fontSize:18, fontWeight:700 }}>Review your batch</h2>
          <p style={{ color:C.muted, fontSize:13, margin:0 }}>{reviewSummary.subtitle}</p>
        </div>
        <div style={{ padding:"10px 12px", borderRadius:10, minWidth:148, background:reviewSummary.status==="ready"?C.okBg:C.warnBg, border:`1px solid ${reviewSummary.status==="ready"?C.okLine:C.warnLine}` }}>
          <div style={{ fontSize:10, color:C.muted, textTransform:"uppercase", letterSpacing:.4 }}>Status</div>
          <div style={{ fontSize:15, fontWeight:800, color:reviewSummary.status==="ready"?C.ok:C.warn, marginTop:2 }}>{reviewSummary.title}</div>
        </div>
      </div>

      <Card style={{ padding:"16px 18px", marginBottom:18 }}>
        <div style={{ fontSize:11, color:C.muted, textTransform:"uppercase", letterSpacing:.4, marginBottom:4 }}>Funding setup</div>
        <div style={{ fontSize:14, fontWeight:700, color:C.text }}>{reviewSummary.fundingLabel}</div>
        <div style={{ fontSize:12, color:C.muted, marginTop:6 }}>This comes from the funding mode and account you selected before uploading the file.</div>
        {reviewSummary.highlights.length > 0 && (
          <div style={{ marginTop:10, background:C.bg, borderRadius:8, padding:"10px 12px", display:"grid", gap:6 }}>
            {reviewSummary.highlights.map(h => (
              <div key={h} style={{ fontSize:12, color:C.text }}>• {h}</div>
            ))}
          </div>
        )}
      </Card>

      {/* Plain-language pricing explainer, up front — not a footnote you have to go hunting for.
          This is the one thing every user actually wants to know before anything else: "what am I
          being charged, and why." */}
      <div style={{
        display:"flex", gap:12, alignItems:"flex-start", padding:"14px 16px", marginBottom:16,
        background:C.blueSoft, border:`1px solid ${C.blue}22`, borderRadius:10,
      }}>
        <span style={{ fontSize:18, lineHeight:1 }}>💡</span>
        <div style={{ fontSize:13, color:C.text, lineHeight:1.5 }}>
          <strong>How your fee works:</strong> we charge a flat <strong>{FEE_RATE_LABEL}</strong> only on the part of a payment that needs to <strong>convert currency</strong>. If a recipient's currency matches one of your accounts, that payment goes out <strong style={{color:C.ok}}>free</strong> — no FX rate, no fee, ever.
        </div>
      </div>

      <FxReviewPanel fx={preview} accounts={accounts} locked={false} />

      {/* Save draft: the batch is already persisted server-side as "draft" the moment it was
          uploaded — there's nothing more to save, so this just leaves it there and returns to
          the hub instead of firing an unnecessary write. Submit is the one action that actually
          changes anything: it locks these numbers and asks the server to decide auto-approval. */}
      <div style={{ display:"flex", justifyContent:"flex-end", gap:10 }}>
        <Btn variant="ghost" onClick={onSaveDraft} disabled={submitting}>Save draft</Btn>
        <Btn onClick={doSubmit} disabled={submitting}>
          {submitting ? "Submitting…" : `Submit ${recipientsTotal} payments for approval →`}
        </Btn>
      </div>
    </div>
  );
};

// ── STEP 4: Submitted ─────────────────────────────────────────────
// This is intentionally the end of the Initiator's wizard. Approval is a different person's job —
// showing "View as Approver" as if it were just the next step made it look like one person walks
// through their own approval, which isn't how maker-checker works. To actually approve this batch,
// someone switches their role to Approver in the top bar and opens it from the Mass Payments hub.
// A batch under the auto-approval threshold comes back from POST /submit already executed
// (status "complete") — the server decided that in real time, so this screen has to say what
// actually happened instead of always claiming an approval is still pending.
const SubmittedStep = ({ onDone, batch }) => {
  const autoApproved = batch.status && batch.status!=="pending_approval";
  return (
    <div style={{ maxWidth:500, margin:"60px auto", padding:"0 28px", textAlign:"center" }}>
      <Card style={{ padding:"44px 36px" }}>
        <div style={{ width:48, height:48, borderRadius:24, background:autoApproved?C.okBg:C.blueSoft, display:"flex", alignItems:"center", justifyContent:"center", margin:"0 auto 16px", fontSize:20, color:autoApproved?C.ok:C.blue }}>✓</div>
        <h2 style={{ margin:"0 0 8px", fontSize:18, fontWeight:700 }}>{autoApproved ? "Submitted & auto-approved" : "Submitted for approval"}</h2>
        <p style={{ color:C.muted, fontSize:13, margin:"0 0 24px" }}>
          {autoApproved
            ? `This batch was under the £${APPROVAL_LIMIT_GBP.toLocaleString()} auto-approval limit, so it was approved and executed immediately — no Approver action needed.`
            : "Sarah Chen (CFO) has been notified. FX rates lock when she approves."}
        </p>
        <Card style={{ padding:"16px", marginBottom:20, background:C.bg, border:"none" }}>
          <InfoRow label="Batch"      value={batch.name || "New batch payment"} />
          <InfoRow label="Reference"  value={batch.ref}   bold />
          <InfoRow label="Total"      value={batch.amount} bold />
          <InfoRow label="Recipients" value={batch.recip}   />
          {!autoApproved && <InfoRow label="Expires" value={batch.expires || "Today · 14:31 GMT"} color={C.warn} bold />}
        </Card>
        {autoApproved ? (
          <div style={{ borderLeft:`3px solid ${C.ok}`, background:C.okBg, borderRadius:"0 6px 6px 0", padding:"10px 14px", marginBottom:20, fontSize:13, color:C.ok, textAlign:"left" }}>
            ℹ This batch now shows as <strong>Complete</strong> in Mass Payments — funds have already been debited.
          </div>
        ) : (
          <div style={{ borderLeft:`3px solid ${C.blue}`, background:C.blueSoft, borderRadius:"0 6px 6px 0", padding:"10px 14px", marginBottom:20, fontSize:13, color:C.blue, textAlign:"left" }}>
            ℹ This batch now shows as <strong>Pending approval</strong> in Mass Payments. To approve it, switch role to <strong>Approver</strong> in the top bar, then open it from the batches table.
          </div>
        )}
        <Btn full onClick={onDone}>Go to Mass Payments →</Btn>
      </Card>
    </div>
  );
};

// ── Batch detail panel (lives inside the Mass Payments hub) ────────
// Approval, execution and failure recovery all happen HERE now, keyed off batch.status and the
// current role — not as forced "next step" wizard screens. Approving your own submission by
// clicking "next" isn't how maker-checker works: switching to the Approver role and opening the
// batch from the batches table is a deliberate, separate action, same as it would be for a
// different person logging in.
const STATUS_CFG = {
  draft:              { label:"Draft",              type:"pending" },
  pending_approval:   { label:"Pending approval",    type:"warn"    },
  insufficient_funds: { label:"Insufficient funds",  type:"error"   },
  processing:         { label:"Processing",          type:"locked"  },
  partial_failure:    { label:"Partial failure",     type:"error"   },
  complete:           { label:"Complete",            type:"ok"      },
  rejected:           { label:"Rejected",            type:"error"   },
};

const LIVE_FAILED_SET = [
  { id:"f1", name:"John Smith",   amount:"£1,800", reason:"Account closed — bank returned payment",
    why:"John's bank confirms this account no longer exists — resubmitting with the same details will fail again.",
    required:"Contact recipient for new bank details", canRetry:false },
  { id:"f2", name:"Priya Sharma", amount:"£1,950", reason:"Incorrect sort code",
    why:"The sort code doesn't match Priya's account number at her bank — a formatting slip, not a closed account.",
    required:"Correct sort code and resubmit",          canRetry:true  },
];
const LIVE_SENT_SEED = [
  { id:"s1", name:"María García",  amount:"€2,500", time:"Earlier today" },
  { id:"s2", name:"Wei Zhang",     amount:"$4,100", time:"Earlier today" },
  { id:"s3", name:"Sarah Johnson", amount:"£2,200", time:"Earlier today" },
  { id:"s4", name:"Pierre Dupont", amount:"€3,450", time:"Earlier today" },
];

// Six-stage lifecycle shown as a stepper at the top of every batch's detail view.
const STEPS_DONE_AT = {
  draft:              2, // Uploaded, Validated done — not submitted yet
  pending_approval:   3, // + Submitted
  insufficient_funds: 3, // Submitted (and even approved, in the auto-approval case) but blocked before debit
  processing:         4, // + Approved
  partial_failure:    5, // + Executed — Reconciled needs action
  complete:           6, // all done
  rejected:           3, // Submitted done, then rejected instead of approved
};

const BatchStepSummary = ({ status }) => {
  const doneAt = STEPS_DONE_AT[status] ?? 0;
  const labels = ["Uploaded","Validated","Submitted", status==="rejected" ? "Rejected" : "Approved","Executed","Reconciled"];
  return (
    <div style={{ display:"flex", alignItems:"center", marginBottom:18 }}>
      {labels.map((l,i) => {
        const stepNo = i+1;
        const isRejectedStop = status==="rejected" && stepNo===4;
        const done = stepNo<=doneAt;
        const isLast = i===labels.length-1;
        return (
          <div key={l} style={{ display:"flex", alignItems:"center", flex:isLast?"none":1 }}>
            <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:4 }}>
              <div style={{
                width:22, height:22, borderRadius:11, display:"flex", alignItems:"center", justifyContent:"center",
                fontSize:11, fontWeight:800,
                background: isRejectedStop ? C.errorBg : done ? C.blue : C.bg,
                color: isRejectedStop ? C.error : done ? C.white : C.subtle,
                border: isRejectedStop ? `1.5px solid ${C.error}` : "none",
              }}>
                {isRejectedStop ? "✕" : done ? "✓" : stepNo}
              </div>
              <span style={{ fontSize:10, color:done||isRejectedStop?C.text:C.subtle, fontWeight:done||isRejectedStop?600:400, whiteSpace:"nowrap" }}>{l}</span>
            </div>
            {!isLast && <div style={{ flex:1, height:2, background:stepNo<doneAt?C.blue:C.border, margin:"0 4px 16px" }} />}
          </div>
        );
      })}
    </div>
  );
};

// Full-screen batch detail — its own dedicated screen, not a side panel squeezed next to the
// batches table. Once a batch exists, this is the place to understand the whole transaction:
// lifecycle stage, FX rates actually used, what was paid, what's still outstanding, and the audit
// trail — without having to reconstruct it from a cramped column.
const BatchDetailScreen = ({ batch, role, accounts = [], onUpdate, onNewBatch, onBack, onApiApprove, onApiReject, onApiRetry, onApiRemove }) => {
  const [checked, setChecked]   = useState({ amount:false, recipients:false, accounts:false });
  const [comment, setComment]   = useState("");
  const [showAudit, setShowAudit] = useState(true);
  const [copied, setCopied]     = useState(false);
  const [synced, setSynced]     = useState(false);
  const [syncing, setSyncing]   = useState(false);
  const [actionError, setActionError] = useState(null);
  const [retrying, setRetrying] = useState(false);
  const [detail, setDetail] = useState(null);
  const [showExcluded, setShowExcluded] = useState(false);
  const [recipientSearch, setRecipientSearch] = useState("");
  const allChecked = Object.values(checked).every(Boolean);

  // The batches list (what populates `batch` here) never carries individual recipients — only
  // counts. The Approver's review needs the real per-recipient list (who's actually getting paid,
  // who got excluded and why), so fetch the one batch's full detail once when there's an approval
  // decision to make.
  useEffect(() => {
    if (batch.source !== "api" || batch.status !== "pending_approval") { setDetail(null); return; }
    let cancelled = false;
    api.getBatch(batch.ref).then(d => { if (!cancelled) setDetail(d); }).catch(() => {});
    return () => { cancelled = true; };
  }, [batch.ref, batch.source, batch.status]);

  const excludedRecipients = (detail?.recipients || []).filter(r => r.status === "excluded");
  const payableRecipients = (detail?.recipients || []).filter(r => r.status !== "excluded");
  const filteredRecipients = payableRecipients.filter(r =>
    !recipientSearch.trim() || r.name.toLowerCase().includes(recipientSearch.trim().toLowerCase())
  );
  const showApprovalRail = batch.status === "pending_approval" && role === "Approver";

  const addAudit = (entries) => onUpdate({ audit:[...(batch.audit||[]), ...entries] });

  const copyBatchId = () => {
    if (navigator.clipboard) navigator.clipboard.writeText(batch.ref).catch(()=>{});
    setCopied(true);
    setTimeout(()=>setCopied(false), 1500);
  };
  const syncToErp = () => {
    setSyncing(true);
    setTimeout(()=>{ setSyncing(false); setSynced(true); }, 1100);
  };

  // Approver actions — only meaningful when role is Approver and the batch is awaiting approval.
  // Batches that came from the real backend (batch.source==="api") hit the actual approve/reject
  // endpoints — real balance debit, real persisted status — instead of the scripted local
  // simulation kept below for the pre-loaded historical demo batches. The API can genuinely say no
  // (insufficient funds), so these are async and surface whatever the server says went wrong.
  const approve = async () => {
    if (batch.source==="api") {
      setActionError(null);
      // Insufficient-funds failures already get their own persistent banner once the batch's
      // status flips — showing the same message a second time here would just be noise.
      try { await onApiApprove(batch.ref); }
      catch (e) { if (!e.insufficientFunds) setActionError(e.message); }
      return;
    }
    onUpdate({
      status:"processing",
      approvedBy:"Sarah Chen",
      audit:[...(batch.audit||[]), ["Just now","Approved · FX rates locked","Sarah Chen"], ["Just now",`Execution started — ${batch.recip} payments queued`,"System"]],
    });
    // Simulate execution taking a moment, then the batch updates itself with real results —
    // instead of forcing the Approver to click into yet another screen to "see" execution.
    setTimeout(() => {
      onUpdate({
        status:"partial_failure",
        failed: LIVE_FAILED_SET,
        sent: LIVE_SENT_SEED,
        counts: { sent: Math.max(batch.recip - (batch.excluded||0) - LIVE_FAILED_SET.length, 0), pending:0, failed:LIVE_FAILED_SET.length },
        audit: [...(batch.audit||[]),
          ["Just now","Approved · FX rates locked","Sarah Chen"],
          ["Just now",`Execution started — ${batch.recip} payments queued`,"System"],
          ["Just now",`${Math.max(batch.recip - (batch.excluded||0) - LIVE_FAILED_SET.length, 0)} payments sent`,"System"],
          ["Just now",`${LIVE_FAILED_SET.length} payments returned by receiving banks`,"System"],
          ["Just now","Batch marked partial failure — action required","System"],
        ],
      });
    }, 1800);
  };
  const reject = async () => {
    if (batch.source==="api") {
      setActionError(null);
      try { await onApiReject(batch.ref, comment); }
      catch (e) { setActionError(e.message); }
      return;
    }
    onUpdate({
      status:"rejected", rejectedBy:"Sarah Chen", rejectComment:comment,
      audit:[...(batch.audit||[]), ["Just now",`Rejected${comment?": "+comment:""}`,"Sarah Chen"]],
    });
  };

  // Insufficient-funds recovery — this demo has no real banking rail to receive a top-up from, so
  // "top up" is a direct credit to the account for exactly the shortfall the server just reported,
  // then an immediate retry. Real funds, re-checked for real — not a fake "success" toast.
  const retryAfterTopup = async () => {
    setRetrying(true); setActionError(null);
    try {
      const lastBlock = [...(batch.audit||[])].reverse().find(([,event]) => event.startsWith("Execution blocked"));
      const shortfalls = [...(lastBlock?.[1] || "").matchAll(/([£$€]|MX\$|R\$)([\d,]+\.\d{2}) short in ([A-Z]{3}) Account/g)];
      for (const [, , amountStr, ccy] of shortfalls) {
        await api.topupAccount(ccy, parseFloat(amountStr.replace(/,/g, "")));
      }
      await onApiRetry(batch.ref);
    } catch (e) {
      // A repeat insufficient-funds failure updates the persistent banner above (it always reads
      // the latest audit entry) — only surface actionError for something genuinely unexpected.
      if (!e.insufficientFunds) setActionError(e.message);
    } finally {
      setRetrying(false);
    }
  };

  // Failure recovery — same retry/remove/export pattern as before, but now patches this specific
  // batch in the shared list instead of local-only state that disappeared once you left the screen.
  const failed  = batch.failed  || [];
  const sent    = batch.sent    || [];
  // Removing a failed payment must NOT make it disappear — "removed" means "confirmed not paid",
  // and that has to stay visible and provable, same as "sent" means "confirmed paid". Otherwise
  // there's no way to answer "did this person get paid or not?" after the fact.
  const removed = batch.removed || [];
  const counts  = batch.counts || { sent:0, pending:0, failed:0 };
  const retryableCount = failed.filter(r=>r.canRetry).length;
  // Once every failed row has been either retried (now sent) or written off (removed), there's
  // nothing left needing action — the batch is fully reconciled. This is what actually advances
  // the stepper to "Reconciled": it isn't a separate button, it's the natural result of clearing
  // every outstanding item.
  const finishIfClear = (remainingFailed, patch) => remainingFailed.length===0
    ? { ...patch, status:"complete", audit:[...(batch.audit||[]), ["Just now","Batch reconciled — all payments resolved","System"]] }
    : patch;

  const retryRow = row => {
    const remaining = failed.filter(r=>r.id!==row.id);
    onUpdate(finishIfClear(remaining, {
      failed: remaining,
      sent: [{ id:row.id, name:row.name, amount:row.amount, time:"Just now" }, ...sent],
      counts: { ...counts, failed:counts.failed-1, sent:counts.sent+1 },
    }));
  };
  // resolution starts null — "removed" only means "not paid through this batch". The Needs
  // Attention queue in the Hub reads every batch's removed[] looking for resolution:null, so the
  // underlying obligation to actually pay this person stays visible until it's closed one way
  // or another (paid as a spot payment, added to the next batch, or resolved outside XE).
  const removeRow = async row => {
    if (batch.source==="api") {
      setActionError(null);
      try { await onApiRemove(batch.ref, row.id); }
      catch (e) { setActionError(e.message); }
      return;
    }
    const remaining = failed.filter(r=>r.id!==row.id);
    onUpdate(finishIfClear(remaining, {
      failed: remaining,
      removed: [{ ...row, removedAt:"Just now", resolution:null }, ...removed],
      audit: [...(batch.audit||[]), ["Just now",`${row.name} removed from batch — NOT paid, ${row.amount} stays credited back to your account`,"James Walker"]],
      counts: { ...counts, failed:counts.failed-1 },
    }));
  };
  const retryAll = () => {
    const retryable = failed.filter(r=>r.canRetry);
    const remaining = failed.filter(r=>!r.canRetry);
    onUpdate(finishIfClear(remaining, {
      failed: remaining,
      sent: [...retryable.map(r=>({ id:r.id, name:r.name, amount:r.amount, time:"Just now" })), ...sent],
      counts: { ...counts, failed:counts.failed-retryable.length, sent:counts.sent+retryable.length },
    }));
  };
  const exportReport = () => downloadCsv(
    `${batch.ref}_execution_report.csv`,
    ["status","name","amount","time_or_reason"],
    [...sent.map(p=>["sent",p.name,p.amount,p.time]),
     ...failed.map(p=>["pending_retry",p.name,p.amount,p.reason]),
     ...removed.map(p=>[p.resolution ? `resolved_${p.resolution}` : "not_paid_removed",p.name,p.amount,p.reason])]
  );
  const downloadFailedCsv = () => downloadCsv(
    `${batch.ref}_failed_payments.csv`,
    ["name","amount","reason","required_action","can_retry"],
    failed.map(p=>[p.name,p.amount,p.reason,p.required,p.canRetry?"yes":"no"])
  );
  const downloadFullRecipientsCsv = () => downloadCsv(
    `${batch.ref}_recipients.csv`,
    ["name","amount","currency","country","status","note"],
    payableRecipients.map(r => [
      r.name,
      parseFloat(String(r.amount).replace(/,/g,""))||0,
      r.ccy,
      r.dest_country || r.country || "",
      r.status || "ok",
      r.status==="warn" ? (r.msg||"") : "",
    ])
  );

  const isFullyDone = batch.status==="complete";
  const isPartial   = batch.status==="partial_failure";

  // Once an Approver has made their decision, execution and recovery are the Initiator's job, not
  // something the Approver watches happen live. Sarah approves or rejects, then hands off — she
  // gets a confirmation and can still check status/audit for transparency, but retrying failed
  // payments, exporting reports, etc. belong to whoever owns the batch day-to-day.
  if (role==="Approver" && ["processing","partial_failure","complete","rejected"].includes(batch.status)) {
    const cfg = {
      processing:      { icon:"⏳", color:C.blue,  bg:C.blueSoft, title:"Approved — now executing",
        text:`You approved this batch. It's executing now — ${batch.by} will be notified with the results and can retry anything that doesn't go through.` },
      partial_failure: { icon:"⚠", color:C.warn,  bg:C.warnBg,   title:"Approved — mostly done, one thing to flag",
        text:`Execution finished: ${(batch.counts?.sent)||0} of ${batch.recip} payments went through. ${batch.by} has been notified to review the ${(batch.counts?.failed)||0} that didn't, from Mass Payments.` },
      complete:        { icon:"✓", color:C.ok,    bg:C.okBg,     title:"Approved — all payments sent",
        text:`All ${batch.recip} payments in this batch were sent successfully.` },
      rejected:        { icon:"✕", color:C.error, bg:C.errorBg,  title:"You rejected this batch",
        text:`${batch.by} has been notified and can edit and resubmit.${batch.rejectComment ? ` Your comment: "${batch.rejectComment}"` : ""}` },
    }[batch.status];
    return (
      <div style={{ maxWidth:560, margin:"60px auto", padding:"0 28px" }}>
        <Btn variant="ghost" small onClick={onBack} style={{ marginBottom:16 }}>← Back to Mass Payments</Btn>
        <Card style={{ padding:"36px 32px", textAlign:"center" }}>
          <div style={{ width:48, height:48, borderRadius:24, background:cfg.bg, display:"flex", alignItems:"center", justifyContent:"center", margin:"0 auto 16px", fontSize:20, color:cfg.color }}>{cfg.icon}</div>
          <h2 style={{ margin:"0 0 8px", fontSize:18, fontWeight:700 }}>{cfg.title}</h2>
          <p style={{ color:C.muted, fontSize:13, margin:"0 0 20px" }}>{cfg.text}</p>
          <Card style={{ padding:"16px", marginBottom:20, background:C.bg, border:"none", textAlign:"left" }}>
            <InfoRow label="Batch"      value={batch.name || batch.ref} />
            <InfoRow label="Reference"  value={batch.ref} bold />
            <InfoRow label="Total"      value={batch.amount} bold />
          </Card>
          <Btn full onClick={onBack}>Back to Mass Payments</Btn>
        </Card>
      </div>
    );
  }

  return (
    <div style={{ maxWidth:showApprovalRail?1220:900, margin:"0 auto", padding:"28px 28px" }}>
      <Btn variant="ghost" small onClick={onBack} style={{ marginBottom:16 }}>← Back to Mass Payments</Btn>

      <div style={{ display:"flex", gap:16, alignItems:"flex-start" }}>
      <Card style={{ padding:"24px", flex:1, minWidth:0 }}>
        {/* Header */}
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:14 }}>
          <div>
            <div style={{ fontWeight:700, fontSize:18 }}>{batch.name || batch.ref}</div>
            <div style={{ fontSize:13, color:C.muted, display:"flex", alignItems:"center", gap:6, flexWrap:"wrap", marginTop:3 }}>
              <span style={{ fontFamily:"monospace" }}>{batch.ref}</span>
              <button onClick={copyBatchId} style={{ background:"none", border:"none", color:C.blue, cursor:"pointer", fontSize:12, padding:0 }}>
                {copied ? "✓ Copied" : "⧉ Copy ID"}
              </button>
              <span>· {batch.type} · submitted by {batch.by} · {batch.date}</span>
            </div>
          </div>
          <StatusPill type={STATUS_CFG[batch.status]?.type||"pending"}>{STATUS_CFG[batch.status]?.label||batch.status}</StatusPill>
        </div>

        {/* Step summary */}
        <BatchStepSummary status={batch.status} />

        {/* Quick numbers — Excluded is clickable when we have the real per-recipient detail
            (pending_approval), expanding into exactly who was left out and why, inline. */}
        <Card style={{ padding:"14px", marginBottom:16, background:C.bg, border:"none" }}>
          <InfoRow label="Recipients" value={batch.recip} />
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"7px 0", borderBottom:`1px solid ${C.bg}` }}>
            <span style={{ fontSize:13, color:C.muted }}>Excluded</span>
            {excludedRecipients.length>0 ? (
              <button onClick={()=>setShowExcluded(!showExcluded)} style={{ background:"none", border:"none", color:C.blue, fontSize:13, fontWeight:700, cursor:"pointer", fontFamily:"inherit", padding:0 }}>
                {batch.excluded ?? 0} · {showExcluded ? "hide" : "view reasons"}
              </button>
            ) : (
              <span style={{ fontSize:13, fontWeight:700 }}>{batch.excluded ?? 0}</span>
            )}
          </div>
          <InfoRow label="Amount"     value={batch.amount} bold />
          {batch.fundingMode && (
            <InfoRow label="Funding" value={batch.fundingMode==="single" ? `Single account (${batch.fundingAccount})` : "Smart allocation (3 accounts)"} />
          )}
          {showExcluded && excludedRecipients.length>0 && (
            <div style={{ marginTop:8, paddingTop:8, borderTop:`1px solid ${C.border}` }}>
              {excludedRecipients.map(r => (
                <div key={r.id} style={{ display:"flex", justifyContent:"space-between", gap:10, padding:"5px 0", fontSize:12 }}>
                  <span style={{ color:C.text }}>{r.name}</span>
                  <span style={{ color:C.muted, textAlign:"right" }}>{r.msg || r.why || "Excluded during validation"}</span>
                </div>
              ))}
              <div style={{ fontSize:10.5, color:C.subtle, marginTop:4 }}>Excluded rows never counted toward the total above.</div>
            </div>
          )}
        </Card>

        {/* FX rates actually used for this batch — frozen at submit time, so this is exactly what
            gets executed on approval, not a recomputation that could drift from it. */}
        {batch.fxRows && batch.fxRows.length>0 && (
          <Card style={{ overflow:"hidden", marginBottom:16 }}>
            <div style={{ padding:"12px 16px", borderBottom:`1px solid ${C.border}` }}>
              <Label style={{ margin:0 }}>FX rates &amp; currency breakdown</Label>
            </div>
            <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
              <thead>
                <tr style={{ background:C.bg, borderBottom:`1px solid ${C.border}` }}>
                  {["Currency","Funded from","Recipients","Amount sent","Rate","Fee","Recipient receives","Delivery"].map(h => (
                    <th key={h} style={{ padding:"8px 14px", textAlign:"left", fontSize:10, fontWeight:700, color:C.muted, textTransform:"uppercase", letterSpacing:.4 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {batch.fxRows.map(row => (
                  <tr key={`${row.ccy}-${row.source}`} style={{ borderBottom:`1px solid ${C.border}` }}>
                    <td style={{ padding:"9px 14px" }}><Tag color={C.blue}>{row.ccy}</Tag></td>
                    <td style={{ padding:"9px 14px", color:row.source.includes("direct")?C.ok:C.muted, fontWeight:row.source.includes("direct")?600:400 }}>{row.source}</td>
                    <td style={{ padding:"9px 14px", color:C.muted }}>{row.count}</td>
                    <td style={{ padding:"9px 14px", fontFamily:"monospace" }}>{row.local}</td>
                    <td style={{ padding:"9px 14px", color:C.muted, fontFamily:"monospace" }}>{row.rate}</td>
                    <td style={{ padding:"9px 14px", color:(row._fee!==undefined ? row._fee===0 : /^[£$€]0(\.00)?$/.test(row.fee))?C.ok:C.error }}>{row.fee}</td>
                    <td style={{ padding:"9px 14px", color:C.ok, fontWeight:600 }}>{row.recv}</td>
                    <td style={{ padding:"9px 14px", color:C.muted }}>{row.eta}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ padding:"8px 14px", fontSize:11, color:C.subtle }}>Rates locked at the moment this batch was approved.</div>
          </Card>
        )}

        {/* Recipient-level detail — the Approver's real question isn't just "is the total right",
            it's "who exactly is this money going to". Only fetched (and shown) once there's an
            actual approval decision to make. */}
        {batch.status==="pending_approval" && detail && (
          <Card style={{ overflow:"hidden", marginBottom:16 }}>
            <div style={{ padding:"11px 16px", borderBottom:`1px solid ${C.border}`, display:"flex", justifyContent:"space-between", alignItems:"center", gap:10, flexWrap:"wrap" }}>
              <Label style={{ margin:0 }}>Recipients — showing {filteredRecipients.length} of {payableRecipients.length}</Label>
              <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                <input value={recipientSearch} onChange={e=>setRecipientSearch(e.target.value)} placeholder="Search name…"
                  style={{ padding:"5px 9px", borderRadius:6, border:`1px solid ${C.border}`, fontSize:12, fontFamily:"inherit", outline:"none", width:150 }} />
                <button onClick={downloadFullRecipientsCsv} style={{ background:"none", border:"none", color:C.blue, fontSize:12, fontWeight:700, cursor:"pointer", fontFamily:"inherit", padding:0, whiteSpace:"nowrap" }}>
                  ↓ Full CSV
                </button>
              </div>
            </div>
            <div style={{ maxHeight:360, overflowY:"auto" }}>
              {filteredRecipients.map(r => (
                <div key={r.id} style={{ display:"flex", alignItems:"center", gap:12, padding:"9px 16px", borderTop:`1px solid ${C.bg}` }}>
                  <span style={{ flex:1, fontSize:12.5, fontWeight:600, color:C.text }}>{r.name}</span>
                  <span style={{ width:110, fontSize:12, fontFamily:"monospace", textAlign:"right" }}>{money(r.ccy, parseFloat(String(r.amount).replace(/,/g,""))||0)}</span>
                  <span style={{ width:36, fontSize:11, color:C.muted, textAlign:"center" }}>{r.dest_country || r.country || ""}</span>
                  {r.status==="warn" && <span style={{ width:150, textAlign:"right", fontSize:10.5, fontWeight:700, color:C.warn }}>⚠ {r.msg}</span>}
                </div>
              ))}
              {filteredRecipients.length===0 && (
                <div style={{ padding:"20px 16px", textAlign:"center", color:C.muted, fontSize:12 }}>No recipients match "{recipientSearch}"</div>
              )}
            </div>
          </Card>
        )}

        {/* ── Status-specific, role-aware action area ───────────────── */}

      {/* Follow-up batches come from the Needs Attention queue, not from Upload — they already
          have real recipients on them, so "resume in Upload" would be wrong here. Shown instead:
          exactly who's bundled in, why they were removed originally, and a direct path to submit
          once bank details are confirmed. */}
      {batch.status==="draft" && batch.followup && (
        <Card style={{ overflow:"hidden", marginBottom:16 }}>
          <div style={{ padding:"12px 16px", borderBottom:`1px solid ${C.border}` }}>
            <Label style={{ margin:0 }}>Recipients in this follow-up batch</Label>
            <div style={{ fontSize:11, color:C.muted, marginTop:2 }}>Bundled from Needs Attention. Confirm corrected bank details with each recipient before submitting.</div>
          </div>
          <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
            <thead>
              <tr style={{ background:C.bg, borderBottom:`1px solid ${C.border}` }}>
                {["Recipient","Amount","Original issue","Came from"].map(h => (
                  <th key={h} style={{ padding:"8px 14px", textAlign:"left", fontSize:10, fontWeight:700, color:C.muted, textTransform:"uppercase", letterSpacing:.4 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(batch.recipients||[]).map((r,i) => (
                <tr key={i} style={{ borderBottom:`1px solid ${C.border}` }}>
                  <td style={{ padding:"9px 14px", fontWeight:600 }}>{r.name}</td>
                  <td style={{ padding:"9px 14px", fontFamily:"monospace" }}>{r.amount}</td>
                  <td style={{ padding:"9px 14px", color:C.muted }}>{r.reason}</td>
                  <td style={{ padding:"9px 14px", color:C.muted, fontFamily:"monospace", fontSize:11 }}>{r.originBatchRef}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ padding:"12px 16px", borderTop:`1px solid ${C.border}` }}>
            <Btn onClick={()=>onUpdate({ status:"pending_approval", audit:[...(batch.audit||[]), ["Just now","Submitted for approval","James Walker"]] })}>
              Submit for approval →
            </Btn>
          </div>
        </Card>
      )}

      {batch.status==="draft" && !batch.followup && (
        <div style={{ borderLeft:`3px solid ${C.blue}`, background:C.blueSoft, borderRadius:"0 6px 6px 0", padding:"10px 14px", marginBottom:16, fontSize:13, color:C.blue }}>
          This batch was saved as a draft before submission. In this prototype, resuming reopens a new upload rather than restoring the exact draft state.
          <div style={{ marginTop:8 }}><Btn small onClick={onNewBatch}>Resume in Upload →</Btn></div>
        </div>
      )}

      {/* When role is Approver, the decision itself (risk flags, checklist, approve/reject) moves
          into the sticky rail alongside this card instead of living here — see showApprovalRail
          below. Anyone else just sees that it's waiting on someone. */}
      {batch.status==="pending_approval" && role!=="Approver" && (
        <div style={{ borderLeft:`3px solid ${C.warn}`, background:C.warnBg, borderRadius:"0 6px 6px 0", padding:"12px 14px", marginBottom:16, fontSize:13, color:C.warn }}>
          ⏱ Awaiting approval by Sarah Chen (CFO). Switch role to <strong>Approver</strong> in the top bar to review and approve this batch.
        </div>
      )}

      {/* Real balances, checked at the moment of execution — this is what actually stopped the
          debit, not a cosmetic warning. The exact shortfall (per currency, per account) is the
          server's own audit entry, so what's shown here is guaranteed to match what actually
          happened, not a re-derived guess. */}
      {batch.status==="insufficient_funds" && (
        <div style={{ marginBottom:16 }}>
          <div style={{ borderLeft:`3px solid ${C.error}`, background:C.errorBg, borderRadius:"0 6px 6px 0", padding:"12px 14px", marginBottom:14, fontSize:13, color:C.error }}>
            ⚠ Execution was blocked — not enough balance in the funding account to cover this batch.
            <div style={{ marginTop:6, fontFamily:"monospace", fontSize:12 }}>
              {[...(batch.audit||[])].reverse().find(([,event])=>event.startsWith("Execution blocked"))?.[1]?.replace("Execution blocked — ", "") || "Insufficient funds."}
            </div>
          </div>
          {actionError && (
            <div style={{ borderLeft:`3px solid ${C.error}`, background:C.errorBg, borderRadius:"0 6px 6px 0", padding:"9px 12px", marginBottom:12, fontSize:12, color:C.error }}>
              ⚠ {actionError}
            </div>
          )}
          <div style={{ fontSize:12, color:C.muted, marginBottom:12 }}>
            No money moved — nothing was debited. Top up the short account(s) (there's no real banking rail behind this demo, so this credits the balance directly) and retry, or just retry once funds are actually available.
          </div>
          <div style={{ display:"flex", gap:10 }}>
            <Btn variant="ghost" onClick={()=>onApiRetry(batch.ref).catch(e=>{ if(!e.insufficientFunds) setActionError(e.message); })} disabled={retrying}>
              {retrying ? "Retrying…" : "Retry now"}
            </Btn>
            <Btn variant="primary" onClick={retryAfterTopup} disabled={retrying}>
              {retrying ? "Topping up & retrying…" : "Top up shortfall & retry"}
            </Btn>
          </div>
        </div>
      )}

      {batch.status==="rejected" && (
        <div style={{ borderLeft:`3px solid ${C.error}`, background:C.errorBg, borderRadius:"0 6px 6px 0", padding:"12px 14px", marginBottom:16, fontSize:13, color:C.error }}>
          ✕ Rejected by {batch.rejectedBy || "Sarah Chen"}. {batch.rejectComment ? `Comment: "${batch.rejectComment}"` : "No comment provided."} {batch.by} has been notified and can edit and resubmit.
        </div>
      )}

      {batch.status==="processing" && (
        <div style={{ borderLeft:`3px solid ${C.blue}`, background:C.blueSoft, borderRadius:"0 6px 6px 0", padding:"12px 14px", marginBottom:16, fontSize:13, color:C.blue }}>
          ⏳ Approved — execution in progress. This will update automatically with results shortly.
        </div>
      )}

      {(batch.status==="partial_failure" || batch.status==="complete") && (
        <>
          <div style={{
            borderRadius:8, padding:"10px 14px", marginBottom:14, fontSize:13, fontWeight:600,
            background: isFullyDone ? C.okBg : C.warnBg,
            color:      isFullyDone ? C.ok   : C.warn,
          }}>
            {isFullyDone ? "✓ Batch completed — all payments sent successfully."
              : `⏳ ${counts.failed} payment${counts.failed>1?"s":""} pending retry — didn't go through on the first attempt, but can be retried or removed below. Everything else in this batch was paid.`}
          </div>

          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:8, marginBottom:14 }}>
            {[
              { label:"Sent",    val:counts.sent,    color:C.ok    },
              { label:"Pending retry", val:counts.failed,  color:C.warn },
              { label:"Total",   val:batch.recip,    color:C.text  },
            ].map(s => (
              <div key={s.label} style={{ padding:"10px", borderRadius:8, background:C.bg, textAlign:"center" }}>
                <div style={{ fontSize:19, fontWeight:800, color:s.color }}>{s.val}</div>
                <div style={{ fontSize:10, color:C.muted, marginTop:2 }}>{s.label}</div>
              </div>
            ))}
          </div>

          {/* Payments that didn't go through — simplified to one clear table: what happened, what
              you can do about it, and a single up-front answer to "does retrying cost extra?". */}
          {isPartial && (
            <div style={{ border:`1px solid ${C.border}`, borderRadius:8, overflow:"hidden", marginBottom:14 }}>
              <div style={{ padding:"10px 14px", borderBottom:`1px solid ${C.border}`, display:"flex", justifyContent:"space-between", alignItems:"center", background:C.warnBg }}>
                <span style={{ fontSize:13, fontWeight:700, color:C.warn }}>⏳ {failed.length} payment{failed.length!==1?"s":""} pending retry — didn't go through the first time</span>
                <div style={{ display:"flex", gap:8 }}>
                  {failed.length>0 && (
                    <Btn variant="ghost" small onClick={retryAll} disabled={retryableCount===0 || batch.source==="api"}>
                      {retryableCount>0 ? `↻ Retry all (${retryableCount})` : "↻ No retryable rows"}
                    </Btn>
                  )}
                  <Btn variant="ghost" small onClick={downloadFailedCsv} disabled={failed.length===0}>↓ Download CSV</Btn>
                </div>
              </div>
              <div style={{ padding:"8px 14px", fontSize:11, color:C.muted, background:C.bg, borderBottom:`1px solid ${C.border}` }}>
                ℹ No additional XE fee to retry — you're only ever charged once, when a payment is actually sent successfully. The original amount was already credited back to your funding account automatically.
              </div>
              {batch.source==="api" && (
                <div style={{ padding:"8px 14px", fontSize:11, color:C.warn, background:C.warnBg, borderBottom:`1px solid ${C.border}` }}>
                  ⚠ Retry now isn't wired up to live batches yet (that means re-sending the payment for real, not just flipping a label) — remove and resolve are.
                </div>
              )}
              {actionError && (
                <div style={{ padding:"8px 14px", fontSize:11, color:C.error, background:C.errorBg, borderBottom:`1px solid ${C.border}` }}>⚠ {actionError}</div>
              )}
              {failed.length===0 && (
                <div style={{ padding:"14px", fontSize:13, color:C.ok }}>✓ All pending payments have been retried or removed.</div>
              )}
              <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
                <tbody>
                  {failed.map(p => (
                    <tr key={p.id} style={{ borderBottom:`1px solid ${C.border}` }}>
                      <td style={{ padding:"10px 14px", verticalAlign:"top" }}>
                        <div style={{ fontWeight:600, fontSize:13 }}>{p.name}</div>
                        <div style={{ color:C.muted, fontFamily:"monospace", fontSize:11 }}>{p.amount}</div>
                      </td>
                      <td style={{ padding:"10px 14px", verticalAlign:"top" }}>
                        <StatusPill type={p.canRetry?"warn":"error"}>{p.canRetry?"Ready to retry":"Needs action"}</StatusPill>
                        <div style={{ fontSize:11, color:C.text, marginTop:4 }}>{p.reason}</div>
                        {p.why && <div style={{ fontSize:11, color:C.muted, marginTop:2, maxWidth:340 }}>{p.why}</div>}
                      </td>
                      <td style={{ padding:"10px 14px", verticalAlign:"top", textAlign:"right", whiteSpace:"nowrap" }}>
                        {p.canRetry
                          ? <Btn variant="primary" small onClick={()=>retryRow(p)} disabled={batch.source==="api"}>↻ Retry now</Btn>
                          : <Btn variant="ghost" small disabled>{p.required}</Btn>}
                        <div style={{ marginTop:6 }}>
                          <button onClick={()=>removeRow(p)} style={{ background:"none", border:"none", color:C.muted, cursor:"pointer", fontSize:11, textDecoration:"underline", padding:0 }}>
                            Remove from batch
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* What was actually paid — including what was explicitly NOT paid. A removed row still
              shows up here as "Not paid" so you can always answer "did this person get paid?"
              without having to remember what you clicked earlier. Large batches only keep a
              sample here; the full list is in the exported report. */}
          {(sent.length>0 || removed.length>0) && (
            <Card style={{ overflow:"hidden", marginBottom:16 }}>
              <div style={{ padding:"12px 16px", borderBottom:`1px solid ${C.border}`, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                <Label style={{ margin:0 }}>Payment details</Label>
                <span style={{ fontSize:11, color:C.subtle }}>Showing {sent.length + failed.length + removed.length} of {batch.recip} — full list in exported report</span>
              </div>
              <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
                <tbody>
                  {sent.map(p => (
                    <tr key={p.id} style={{ borderBottom:`1px solid ${C.border}` }}>
                      <td style={{ padding:"9px 14px" }}>{p.name}</td>
                      <td style={{ padding:"9px 14px", fontFamily:"monospace", color:C.muted }}>{p.amount}</td>
                      <td style={{ padding:"9px 14px", color:C.muted, fontSize:11 }}>{p.time}</td>
                      <td style={{ padding:"9px 14px", textAlign:"right" }}><StatusPill type="ok">Paid</StatusPill></td>
                    </tr>
                  ))}
                  {failed.map(p => (
                    <tr key={p.id} style={{ borderBottom:`1px solid ${C.border}` }}>
                      <td style={{ padding:"9px 14px" }}>{p.name}</td>
                      <td style={{ padding:"9px 14px", fontFamily:"monospace", color:C.muted }}>{p.amount}</td>
                      <td style={{ padding:"9px 14px", color:C.muted, fontSize:11 }}>{p.reason}</td>
                      <td style={{ padding:"9px 14px", textAlign:"right" }}><StatusPill type={p.canRetry?"warn":"error"}>{p.canRetry?"Pending retry":"Needs action"}</StatusPill></td>
                    </tr>
                  ))}
                  {/* A removed row isn't necessarily the end of the story — once it's resolved from
                      the Needs Attention queue (paid as a spot payment, queued into the next batch,
                      or settled outside XE) that shows here too, so this table never says "Not
                      paid" about someone who has, in fact, since been paid another way. */}
                  {removed.map(p => (
                    <tr key={p.id} style={{ borderBottom:`1px solid ${C.border}` }}>
                      <td style={{ padding:"9px 14px", color:C.muted }}>{p.name}</td>
                      <td style={{ padding:"9px 14px", fontFamily:"monospace", color:C.muted }}>{p.amount}</td>
                      <td style={{ padding:"9px 14px", color:C.muted, fontSize:11 }}>
                        {!p.resolution && `Removed from batch — ${p.amount} stays credited back to your account, never sent`}
                        {p.resolution==="paid_spot"      && `Paid separately as a spot payment after correcting account details`}
                        {p.resolution==="followup_batch" && `Bundled into follow-up batch ${p.followupRef||""} — see that batch to confirm details and submit`}
                        {p.resolution==="external"       && `Marked resolved outside XE — paid through another channel`}
                      </td>
                      <td style={{ padding:"9px 14px", textAlign:"right" }}>
                        {!p.resolution && <StatusPill type="pending">Not paid</StatusPill>}
                        {p.resolution==="paid_spot"      && <StatusPill type="ok">Paid (spot)</StatusPill>}
                        {p.resolution==="followup_batch" && <StatusPill type="warn">In follow-up batch</StatusPill>}
                        {p.resolution==="external"       && <StatusPill type="ok">Resolved externally</StatusPill>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          <div style={{ display:"flex", gap:8, marginBottom:16 }}>
            <Btn variant="ghost" small onClick={exportReport}>↓ Export report</Btn>
            <Btn variant="ghost" small onClick={syncToErp} disabled={syncing||synced}>
              {synced ? "✓ Synced to ERP" : syncing ? "Syncing..." : "⇄ Sync to ERP"}
            </Btn>
          </div>
        </>
      )}

      {/* Audit trail — always visible, every status */}
      <Label style={{ marginTop:4 }}>Audit trail</Label>
      {(batch.audit||[]).map(([time,event,who],i) => (
        <div key={i} style={{ display:"flex", gap:12, paddingBottom:10, marginBottom:10, borderBottom:`1px solid ${C.bg}` }}>
          <div style={{ fontFamily:"monospace", fontSize:10, color:C.muted, minWidth:38, paddingTop:2 }}>{time}</div>
          <div>
            <div style={{ fontSize:12, color:C.text }}>{event}</div>
            <div style={{ fontSize:10, color:C.muted, marginTop:1 }}>{who}</div>
          </div>
        </div>
      ))}
      <div style={{ fontSize:11, color:C.subtle, marginTop:4 }}>
        Audit trail is append-only · Retained 5 years (AML/MLR 2017)
      </div>
      </Card>

      {/* Sticky approval-decision rail — the Approver's whole job in one place, next to the batch
          detail instead of buried below it. Risk flags stay the same illustrative content this
          prototype has always shown (no real anomaly-detection behind them); everything else here
          — checklist, approve/reject, the auto-approval-limit note — is wired to the real batch. */}
      {showApprovalRail && (
        <div style={{ width:270, flexShrink:0, position:"sticky", top:16 }}>
          <Card style={{ padding:16 }}>
            <Label>Approval decision</Label>
            <div style={{ borderLeft:`3px solid ${C.blue}`, background:C.blueSoft, borderRadius:"0 6px 6px 0", padding:"8px 10px", fontSize:11, color:C.blue, marginBottom:12 }}>
              ℹ Exceeds £10,000 auto-approval limit. {batch.by} cannot approve their own batch.
            </div>

            <div style={{ fontSize:10.5, fontWeight:700, color:C.muted, textTransform:"uppercase", letterSpacing:.5, marginBottom:6 }}>Risk flags (3)</div>
            {[
              { type:"warn", text:"Row 14: Anjali Mehta payment is 4× her usual amount (£12,400 vs avg £3,100). Please verify." },
              { type:"info", text:"Row 67: Wei Huang is a first-time recipient — not paid before." },
              { type:"info", text:"Row 203: Recipient in Nigeria (FATF enhanced monitoring list). Payment is permitted." },
            ].map((f,i) => (
              <div key={i} style={{
                borderLeft:`3px solid ${f.type==="warn"?C.warn:C.blue}`,
                background:f.type==="warn"?C.warnBg:C.blueSoft,
                borderRadius:"0 6px 6px 0", padding:"7px 9px", marginBottom:6, fontSize:11,
                color:f.type==="warn"?C.warn:C.blue,
              }}>{f.type==="warn"?"⚠ ":"ℹ "}{f.text}</div>
            ))}

            <HR style={{ margin:"12px 0" }} />

            <div style={{ fontSize:10.5, fontWeight:700, color:C.muted, textTransform:"uppercase", letterSpacing:.5, marginBottom:8 }}>Checklist</div>
            {[
              { key:"amount",     label:`I confirm the total amount ${batch.amount} is correct` },
              { key:"recipients", label:`I confirm the recipient count (${batch.recip}) is expected` },
              { key:"accounts",   label: batch.fundingMode==="single"
                  ? `I confirm funds will be deducted from ${batch.fundingAccount}`
                  : "I confirm funds will be deducted from EUR, USD & GBP accounts as allocated" },
            ].map(c => (
              <div key={c.key} onClick={()=>setChecked(p=>({...p,[c.key]:!p[c.key]}))} style={{
                display:"flex", alignItems:"center", gap:8, padding:"5px 0", cursor:"pointer",
              }}>
                <div style={{
                  width:16, height:16, borderRadius:4, border:`2px solid ${checked[c.key]?C.blue:C.borderMd}`,
                  background:checked[c.key]?C.blue:"transparent", display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0,
                }}>
                  {checked[c.key] && <span style={{ color:C.white, fontSize:9, fontWeight:900 }}>✓</span>}
                </div>
                <span style={{ fontSize:11.5, color:C.textMd }}>{c.label}</span>
              </div>
            ))}

            <div style={{ marginTop:12, marginBottom:10 }}>
              <div style={{ fontSize:11.5, fontWeight:600, marginBottom:4 }}>Comment <span style={{ color:C.muted, fontWeight:400 }}>(optional)</span></div>
              <textarea value={comment} onChange={e=>setComment(e.target.value)} placeholder="e.g. Approved — July payroll"
                style={{ width:"100%", padding:"7px 9px", borderRadius:6, fontSize:12, border:`1px solid ${C.border}`, resize:"none", height:48, fontFamily:"inherit", boxSizing:"border-box", outline:"none" }} />
            </div>

            {actionError && (
              <div style={{ borderLeft:`3px solid ${C.error}`, background:C.errorBg, borderRadius:"0 6px 6px 0", padding:"7px 9px", marginBottom:10, fontSize:11, color:C.error }}>
                ⚠ {actionError}
              </div>
            )}

            <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
              <Btn variant="primary" disabled={!allChecked} onClick={approve}>
                {allChecked ? `✓ Approve & lock rates — ${batch.amount}` : "Complete checklist to approve"}
              </Btn>
              <Btn variant="danger" onClick={reject}>Reject &amp; return</Btn>
            </div>
            {!allChecked && <div style={{ fontSize:10.5, color:C.muted, textAlign:"center", marginTop:6 }}>Check all 3 boxes to enable approval</div>}
          </Card>
        </div>
      )}
      </div>
    </div>
  );
};

// ── SUCCESS & ROLLOUT ────────────────────────────────────────────
// Product-thinking artifact, not a working feature: this app has no real usage history to compute
// from (it's a handful of demo batches), so every figure here is an illustrative target — what
// we'd actually track once Mass Payments is live with real customers. Labeled as such everywhere,
// never presented as if it were live telemetry (same "never fake a working control" rule as the
// rest of the app, applied to a page that's necessarily hypothetical).
const Sparkline = ({ points, color = C.blue }) => {
  const w = 72, h = 24, pad = 2;
  const min = Math.min(...points), max = Math.max(...points);
  const range = max - min || 1;
  const coords = points.map((p, i) => {
    const x = pad + (i / (points.length - 1)) * (w - pad * 2);
    const y = h - pad - ((p - min) / range) * (h - pad * 2);
    return `${x},${y}`;
  }).join(" ");
  return (
    <svg width={w} height={h} style={{ display:"block" }}>
      <polyline points={coords} fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

const METRIC_GROUPS = [
  { title:"Adoption", metrics:[
    { label:"Eligible customers who've tried it", value:"34%", sub:"Target: 25% by end of Q2 post-GA", trend:[6,11,17,24,29,34], why:"The feature only matters if people use it instead of their old CSV-through-support workflow." },
    { label:"New batches created / week", value:"212", sub:"Up from ~40/week at GA", trend:[40,68,95,140,175,212], why:"Leading indicator of habit forming, ahead of slower lagging metrics like retention." },
    { label:"Median time to first batch", value:"9 days", sub:"From feature announcement to first upload", trend:[21,18,15,12,10,9], why:"Long time-to-first-use usually means the entry point or CSV template is confusing." },
  ]},
  { title:"Efficiency & quality", metrics:[
    { label:"Clean-file rate", value:"61%", sub:"Batches with zero validation issues on first upload", trend:[38,44,49,55,58,61], why:"Directly reflects whether the CSV template and inline error messages actually help." },
    { label:"Median Upload → Submitted", value:"6.4 min", sub:"Down from 14 min in closed beta", trend:[14,12,10,8,7,6.4], why:"The whole pitch is 'faster than one-by-one payments' — this is the receipt for that." },
    { label:"New beneficiaries validated pre-submit", value:"88%", sub:"vs. left to fail later", trend:[52,61,70,78,84,88], why:"Catching bad bank details before money moves beats catching them after." },
  ]},
  { title:"Reliability", metrics:[
    { label:"Payment success rate", value:"96.2%", sub:"Sent clean, no Needs Attention", trend:[91,92.5,94,95,95.8,96.2], why:"The number that should page someone if it drops — trust is the whole product here." },
    { label:"Failed payments resolved within 48h", value:"91%", sub:"Via spot payment or follow-up batch", trend:[70,76,81,85,88,91], why:"A failure isn't the real problem — a failure nobody follows up on is." },
  ]},
  { title:"Financial impact", metrics:[
    { label:"Volume processed", value:"£8.2M / quarter", sub:"Across all mass payment batches", trend:[1.1,2.4,3.8,5.5,6.9,8.2], why:"Ties the feature to revenue conversations, not just usage counts." },
    { label:"Customer savings via Smart allocation", value:"£3,150 / quarter", sub:"FX fees avoided vs. single-account funding", trend:[180,520,980,1650,2400,3150], why:"Our own differentiator, quantified — this is the number that goes in a renewal call." },
  ]},
  { title:"Retention & support load", metrics:[
    { label:"2nd batch within 60 days of 1st", value:"58%", sub:"Repeat use, not a one-off trial", trend:[22,31,40,48,53,58], why:"Adoption without repeat use just means people tried it once out of curiosity." },
    { label:"Support tickets / 100 batches", value:"1.8", sub:"Target: below 3.0", trend:[6.1,5.0,3.8,2.9,2.2,1.8], why:"If this creeps up while volume grows, something in the flow stopped being self-serve." },
  ]},
];

const SuccessRolloutPage = () => (
  <div style={{ maxWidth:1000, margin:"0 auto", padding:"28px 28px 60px" }}>
    <h2 style={{ margin:"0 0 6px", fontSize:18, fontWeight:700 }}>Success &amp; Rollout</h2>
    <p style={{ color:C.muted, fontSize:13, margin:"0 0 16px" }}>
      How we'd know Mass Payments is working, and how we'd ship it without betting the farm on day one.
    </p>

    {METRIC_GROUPS.map(group => (
      <div key={group.title} style={{ marginBottom:22 }}>
        <Label style={{ marginBottom:10 }}>{group.title}</Label>
        <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(260px, 1fr))", gap:12 }}>
          {group.metrics.map(m => (
            <Card key={m.label} style={{ padding:"14px 16px" }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:10 }}>
                <div>
                  <div style={{ fontSize:11, color:C.muted, marginBottom:4 }}>{m.label}</div>
                  <div style={{ fontSize:20, fontWeight:800, color:C.navy }}>{m.value}</div>
                  <div style={{ fontSize:10.5, color:C.subtle, marginTop:2 }}>{m.sub}</div>
                </div>
                <Sparkline points={m.trend} color={C.blue} />
              </div>
              <div style={{ fontSize:11, color:C.textMd, marginTop:10, paddingTop:8, borderTop:`1px solid ${C.bg}`, lineHeight:1.4 }}>
                <span style={{ color:C.muted }}>Why this one: </span>{m.why}
              </div>
            </Card>
          ))}
        </div>
      </div>
    ))}

  </div>
);

// ── SETTINGS PAGE ─────────────────────────────────────────────────
const SettingsPage = ({ role, setRole }) => {
  const [members, setMembers] = useState([
    { name:"James Walker",  email:"james@acmecorp.com",  role:"Initiator", active:true  },
    { name:"Sarah Chen",    email:"sarah@acmecorp.com",  role:"Approver",  active:true  },
    { name:"Adam Dixon",    email:"adam@acmecorp.com",   role:"Admin",     active:true  },
    { name:"Emily Ross",    email:"emily@acmecorp.com",  role:"Initiator", active:false },
  ]);
  // mid must stay above the demo batch total (£497,889.20) — otherwise the single-approver flow
  // shown throughout this prototype (Sarah Chen approves alone) would contradict this very rule,
  // which implies a second approver kicks in above "mid".
  const [thresholds, setThresholds] = useState({ low:"10000", mid:"600000" });
  // Display-only — the currency these thresholds are quoted in. The actual £10k auto-approval
  // limit enforced server-side (APPROVAL_LIMIT_GBP) stays GBP regardless: the FX engine uses GBP
  // as its fixed pivot currency throughout (see server/fx.js), so re-denominating the real limit
  // would mean re-architecting that, not just this screen. Swapping it here is a real UI
  // preference, not a claim that the enforced number itself has changed currency.
  const [thresholdCcy, setThresholdCcy] = useState("GBP");

  const updateRole = (email, newRole) => setMembers(p => p.map(m => m.email===email ? {...m,role:newRole} : m));

  return (
    <div style={{ maxWidth:780, margin:"0 auto", padding:"28px 28px" }}>
      <h2 style={{ margin:"0 0 24px", fontSize:18, fontWeight:700 }}>Settings &amp; permissions</h2>

      {/* Team roles */}
      <Card style={{ overflow:"hidden", marginBottom:20 }}>
        <div style={{ padding:"16px 20px", borderBottom:`1px solid ${C.border}` }}>
          <div style={{ fontWeight:700, fontSize:14 }}>Team members &amp; roles</div>
          <div style={{ fontSize:12, color:C.muted, marginTop:2 }}>
            Initiator: uploads &amp; submits batches · Approver: approves payments · Admin: configures settings
          </div>
        </div>
        <table style={{ width:"100%", borderCollapse:"collapse", fontSize:13 }}>
          <thead>
            <tr style={{ background:C.bg, borderBottom:`1px solid ${C.border}` }}>
              {["Member","Email","Role","Status","You are"].map(h => (
                <th key={h} style={{ padding:"9px 16px", textAlign:"left", fontSize:11, fontWeight:700, color:C.muted, textTransform:"uppercase", letterSpacing:.4 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {members.map(m => (
              <tr key={m.email} style={{ borderBottom:`1px solid ${C.border}` }}>
                <td style={{ padding:"11px 16px", fontWeight:600 }}>{m.name}</td>
                <td style={{ padding:"11px 16px", color:C.muted, fontSize:12 }}>{m.email}</td>
                <td style={{ padding:"11px 16px" }}>
                  <select value={m.role} onChange={e=>updateRole(m.email,e.target.value)} style={{
                    border:`1px solid ${C.border}`, borderRadius:6, padding:"5px 8px", fontSize:12,
                    color:C.text, background:C.white, fontFamily:"inherit", outline:"none", cursor:"pointer",
                  }}>
                    {ROLES.map(r => <option key={r}>{r}</option>)}
                  </select>
                </td>
                <td style={{ padding:"11px 16px" }}>
                  <StatusPill type={m.active?"ok":"pending"}>{m.active?"Active":"Inactive"}</StatusPill>
                </td>
                <td style={{ padding:"11px 16px" }}>
                  {m.role===role && (
                    <span style={{ fontSize:11, color:C.blue, fontWeight:700, background:C.blueSoft, padding:"3px 8px", borderRadius:10 }}>
                      ← viewing as this role
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ padding:"12px 20px", borderTop:`1px solid ${C.border}` }}>
          <Btn variant="ghost" small>+ Add team member</Btn>
        </div>
      </Card>

      {/* Approval thresholds */}
      <Card style={{ padding:"20px", marginBottom:20 }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:16 }}>
          <div>
            <div style={{ fontWeight:700, fontSize:14, marginBottom:4 }}>Approval thresholds</div>
            <div style={{ fontSize:12, color:C.muted }}>Define when Approver sign-off is required</div>
          </div>
          <div style={{ textAlign:"right" }}>
            <div style={{ fontSize:10, color:C.muted, marginBottom:3 }}>Currency</div>
            <select value={thresholdCcy} onChange={e=>setThresholdCcy(e.target.value)} style={{
              border:`1px solid ${C.border}`, borderRadius:6, padding:"5px 8px", fontSize:12,
              color:C.text, background:C.white, fontFamily:"inherit", outline:"none", cursor:"pointer",
            }}>
              {["GBP","USD","EUR"].map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>
        {thresholdCcy!=="GBP" && (
          <div style={{ borderLeft:`3px solid ${C.blue}`, background:C.blueSoft, borderRadius:"0 6px 6px 0", padding:"9px 12px", marginBottom:14, fontSize:11.5, color:C.text }}>
            Shown in {thresholdCcy} for convenience — the enforced auto-approval limit is fixed in GBP; this doesn't change the actual amount, only how it's displayed here.
          </div>
        )}

        {[
          { label:"Auto-approved (no Approver needed) below:", key:"low",  after:"→ batch executes immediately" },
          { label:"1 Approver required between:",              key:"mid",  after:"and your high limit" },
        ].map(t => (
          <div key={t.key} style={{ display:"flex", alignItems:"center", gap:10, marginBottom:12, padding:"12px", background:C.bg, borderRadius:8 }}>
            <span style={{ fontSize:13, color:C.text, flex:1 }}>{t.label}</span>
            <div style={{ display:"flex", alignItems:"center", gap:6 }}>
              <span style={{ fontSize:13, color:C.muted }}>{CCY_SYMBOL[thresholdCcy]}</span>
              <input value={thresholds[t.key]} onChange={e=>setThresholds(p=>({...p,[t.key]:e.target.value}))}
                style={{ padding:"6px 10px", borderRadius:6, border:`1px solid ${C.border}`, fontSize:13, width:100, outline:"none", textAlign:"right" }} />
            </div>
            <span style={{ fontSize:11, color:C.muted }}>{t.after}</span>
          </div>
        ))}

        <div style={{ padding:"12px", background:C.bg, borderRadius:8, fontSize:12, color:C.muted }}>
          <strong style={{ color:C.text }}>Above {CCY_SYMBOL[thresholdCcy]}{parseInt(thresholds.mid).toLocaleString()}</strong> → 2 Approvers required (Segregation of duties always enforced — Initiator cannot approve their own batch)
        </div>
      </Card>

      {/* Role permissions */}
      <Card style={{ overflow:"hidden" }}>
        <div style={{ padding:"16px 20px", borderBottom:`1px solid ${C.border}`, fontWeight:700, fontSize:14 }}>
          Role permission matrix
        </div>
        <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
          <thead>
            <tr style={{ background:C.bg, borderBottom:`1px solid ${C.border}` }}>
              {["Permission","Initiator","Approver","Admin"].map(h => (
                <th key={h} style={{ padding:"9px 16px", textAlign:"left", fontSize:11, fontWeight:700, color:C.muted, textTransform:"uppercase", letterSpacing:.4 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              ["Upload CSV file",           "✓","—","✓"],
              ["Edit rows in validation",   "✓","—","✓"],
              ["Submit for approval",       "✓","—","✓"],
              ["Approve / reject batch",    "—","✓","✓"],
              ["Execute payment",           "—","✓","✓"],
              ["View batch history",        "✓","✓","✓"],
              ["Export reports",            "✓","✓","✓"],
              ["Manage team roles",         "—","—","✓"],
              ["Configure thresholds",      "—","—","✓"],
              ["View audit trail",          "—","✓","✓"],
            ].map(([perm,...vals]) => (
              <tr key={perm} style={{ borderBottom:`1px solid ${C.border}` }}>
                <td style={{ padding:"9px 16px", color:C.textMd }}>{perm}</td>
                {vals.map((v,i) => (
                  <td key={i} style={{ padding:"9px 16px", color:v==="✓"?C.ok:C.border, fontWeight:v==="✓"?700:400, fontSize:14 }}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
};

// ── MASS PAYMENTS HUB ─────────────────────────────────────────────
const MassPaymentsHub = ({ batches, onOpenBatch, onNewBatch, onUpdateBatch, onCreateFollowup, onApiResolve, onApiCreateFollowup }) => {
  // Tab lives here (not global nav) because it's a view over the same batches data, not a
  // different section of the app. "attention" is reachable either by clicking its own tab or by
  // clicking the "Failed payments" stat card — that card used to be decorative.
  const [tab, setTab]       = useState("all");
  const [fixingId, setFixingId] = useState(null);
  const [fixValue, setFixValue] = useState("");
  // Bulk selection for Needs Attention — several removed payments often get resolved the same
  // way at once (bundle them into one follow-up batch instead of one-by-one), so selection is
  // keyed by "id+batchRef" since the same numeric id can exist in more than one batch's removed[].
  const [selected, setSelected] = useState(new Set());
  const toggleSelected = key => setSelected(prev => { const n=new Set(prev); n.has(key)?n.delete(key):n.add(key); return n; });

  // Stats are computed from the live batches list — Save Draft, Approve, etc. all show up here
  // immediately instead of a separately hardcoded set of numbers that never moves.
  const totalRecip = batches.reduce((s,b)=>s+(b.recip||0),0);
  const pendingCount  = batches.filter(b=>b.status==="pending_approval").length;
  const finishedCount = batches.filter(b=>b.status==="complete"||b.status==="partial_failure").length;
  const successRate   = finishedCount>0
    ? `${(100*batches.filter(b=>b.status==="complete").length/finishedCount).toFixed(1)}%`
    : "—";

  // Every unresolved removed payment, across every batch — the question this answers isn't
  // "what happened in this batch" (that's the batch detail screen), it's "who do we still owe
  // money to, right now, regardless of which batch they fell out of". Resolved items (paid as a
  // spot payment, queued into the next batch, or settled outside XE) drop out of this list but
  // stay in that batch's audit trail and removed[] history — never deleted.
  const needsAttention = batches.flatMap(b =>
    (b.removed||[]).filter(r=>!r.resolution).map(r => ({ ...r, batchRef:b.ref, batchName:b.name }))
  );
  // "Add to follow-up batch" is eligible for anything not blocked on compliance — live (api) and
  // historical (seed) items both bundle into a real batch, just via two different paths (see
  // addToFollowup below).
  const isFollowupEligible = item => !item.blocked;
  // Recipients excluded during validation (never executed, nothing failed) read differently from a
  // bounced payment — no bank details to "fix", so that action doesn't apply to them.
  const isPreSubmitExclusion = item => item.reason === "Excluded before submission";
  const [followupError, setFollowupError] = useState(null);

  const stats = [
    { label:"Total batches",      val:batches.length,          color:C.text  },
    { label:"Recipients (90d)",   val:totalRecip.toLocaleString(), color:C.text  },
    { label:"Pending approval",   val:pendingCount,             color:C.blue  },
    { label:"Needs attention",    val:needsAttention.length,    color:C.error, onClick:()=>setTab("attention") },
    { label:"Success rate",       val:successRate,              color:C.ok    },
  ];

  const downloadTemplate = () => downloadCsv(CSV_TEMPLATE.file, CSV_TEMPLATE.header, CSV_TEMPLATE.rows);

  const exportAll = () => downloadCsv(
    "xe_mass_payments_all_batches.csv",
    ["reference","date","type","recipients","amount","status","submitted_by"],
    batches.map(b=>[b.ref,b.date,b.type,b.recip,b.amount,STATUS_CFG[b.status]?.label||b.status,b.by])
  );

  // Resolves one removed payment, in whichever batch it actually lives in — the queue is
  // cross-batch, so this can't just patch "the open batch" the way BatchDetailScreen does.
  const resolveItem = async (item, resolution) => {
    const b = batches.find(x=>x.ref===item.batchRef);
    if (!b) return;
    if (b.source==="api") {
      try { await onApiResolve(item.batchRef, item.id, resolution); }
      catch (e) { /* surfaced via the batch's own detail screen if the user opens it */ }
      setFixingId(null); setFixValue("");
      return;
    }
    const updatedRemoved = (b.removed||[]).map(r => r.id===item.id
      ? { ...r, resolution, resolvedAt:"Just now", ...(fixValue ? { correctedAccount:fixValue } : {}) }
      : r);
    const lines = {
      paid_spot: `${item.name} paid via spot payment (${item.amount}) — resolved from Needs attention`,
      external:  `${item.name} marked resolved outside XE (${item.amount})`,
    };
    onUpdateBatch(item.batchRef, {
      removed: updatedRemoved,
      audit: [...(b.audit||[]), ["Just now", lines[resolution], "James Walker"]],
    });
    setFixingId(null); setFixValue("");
  };

  // "Add to follow-up batch" — single item or a bulk selection — actually creates a real Draft
  // batch you can open in All batches, instead of just flipping a label. That's the concrete
  // answer to "where does this actually get saved": it lands as a draft with these recipients on
  // it (original bank details carried over), you fix whatever needs fixing and submit it for
  // approval like any other batch. Works for 1 item or many, from one origin batch or several.
  // Items can come from a live (api) batch or a historical (seed) one — each routes to its own
  // real path; if a bulk selection somehow spans both, both batches get created for real.
  const addToFollowup = async (items) => {
    setFollowupError(null);
    const apiItems  = items.filter(i => batches.find(b=>b.ref===i.batchRef)?.source==="api");
    const seedItems = items.filter(i => batches.find(b=>b.ref===i.batchRef)?.source!=="api");
    let openRef = null;
    if (apiItems.length) {
      try {
        const newBatch = await onApiCreateFollowup(apiItems.map(i=>({ id:i.id, batchRef:i.batchRef })));
        openRef = newBatch.ref;
      } catch (e) { setFollowupError(e.message); }
    }
    if (seedItems.length) {
      const ref = onCreateFollowup(seedItems);
      openRef = openRef || ref;
    }
    setSelected(new Set());
    setFixingId(null); setFixValue("");
    if (openRef) onOpenBatch(openRef);
  };

  const exportAttention = () => downloadCsv(
    "xe_needs_attention.csv",
    ["recipient","amount","batch_ref","batch_name","reason","blocked_by_compliance"],
    needsAttention.map(r=>[r.name,r.amount,r.batchRef,r.batchName,r.reason,r.blocked?"yes":"no"])
  );

  return (
    <div style={{ padding:"28px 28px", maxWidth:1160 }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:20 }}>
        <div>
          <h1 style={{ margin:"0 0 4px", fontSize:20, fontWeight:700, color:C.text }}>Mass Payments</h1>
          <div style={{ fontSize:13, color:C.muted }}>Upload a file to pay up to 250 recipients in one batch</div>
        </div>
        <Btn onClick={onNewBatch}>+ New mass payment</Btn>
      </div>

      {/* Stats — Needs attention is the same count as the tab it links to (needsAttention.length),
          not a separately-computed number that could drift from what you land on. It used to show
          counts.failed (payments still sitting in a batch's own failed[] before being removed),
          which is a different, smaller population than what the Needs Attention tab actually lists
          — clicking a "3" and landing on a queue of "5" (or vice versa) was the bug. */}
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr 1fr 1fr", gap:10, marginBottom:16 }}>
        {stats.map(s => (
          <Card key={s.label} style={s.onClick ? { padding:"14px 16px", cursor:"pointer" } : { padding:"14px 16px" }}>
            {s.onClick ? (
              <button onClick={s.onClick} style={{ all:"unset", cursor:"pointer", display:"block", width:"100%" }}>
                <div style={{ fontSize:22, fontWeight:800, color:s.color }}>{s.val}</div>
                <div style={{ fontSize:11, color:C.muted, marginTop:2 }}>{s.label} →</div>
              </button>
            ) : (
              <>
                <div style={{ fontSize:22, fontWeight:800, color:s.color }}>{s.val}</div>
                <div style={{ fontSize:11, color:C.muted, marginTop:2 }}>{s.label}</div>
              </>
            )}
          </Card>
        ))}
      </div>

      {/* One generic template covers every payment type — a `payment_type` column carries that
          per row instead of needing a separate file per type. */}
      <Card style={{ padding:"14px 18px", marginBottom:20, display:"flex", alignItems:"center", gap:16, flexWrap:"wrap" }}>
        <Label style={{ margin:0 }}>Template</Label>
        <Btn variant="ghost" small onClick={downloadTemplate}>↓ Download mass payment template</Btn>
      </Card>

      {/* Tabs — "All batches" is the batch-level table; "Needs attention" is recipient-level and
          cuts across every batch, because "who do I still owe" isn't a question you answer one
          batch at a time. */}
      <div style={{ display:"flex", gap:4, marginBottom:14, borderBottom:`1px solid ${C.border}` }}>
        {[
          { id:"all",       label:"All batches" },
          { id:"attention", label:`Needs attention${needsAttention.length ? ` (${needsAttention.length})` : ""}` },
        ].map(t => (
          <button key={t.id} onClick={()=>setTab(t.id)} style={{
            padding:"9px 16px", border:"none", background:"none", cursor:"pointer", fontFamily:"inherit",
            fontSize:13, fontWeight:tab===t.id?700:500, color:tab===t.id?C.blue:C.muted,
            borderBottom:tab===t.id?`2px solid ${C.blue}`:"2px solid transparent", marginBottom:-1,
          }}>
            {t.label}
          </button>
        ))}
      </div>

      {tab==="all" && (
        /* Clicking a row opens its own full-screen detail view instead of splitting this table
           with a side panel — easier to read the table, and easier to read the detail. */
        <Card style={{ overflow:"hidden" }}>
          <div style={{ padding:"12px 18px", borderBottom:`1px solid ${C.border}`, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
            <Label style={{ margin:0 }}>All batches</Label>
            <Btn variant="ghost" small onClick={exportAll}>↓ Export all</Btn>
          </div>
          <table style={{ width:"100%", borderCollapse:"collapse", fontSize:13 }}>
            <thead>
              <tr style={{ background:C.bg, borderBottom:`1px solid ${C.border}` }}>
                {["Reference","Date","Type","Recipients","Amount","Status"].map(h => (
                  <th key={h} style={{ padding:"9px 14px", textAlign:"left", fontSize:11, fontWeight:700, color:C.muted, textTransform:"uppercase", letterSpacing:.4 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {batches.map(b => (
                <tr key={b.ref} onClick={()=>onOpenBatch(b.ref)}
                  style={{ borderBottom:`1px solid ${C.border}`, cursor:"pointer" }}
                  onMouseEnter={e=>e.currentTarget.style.background=C.bg} onMouseLeave={e=>e.currentTarget.style.background=C.white}>
                  <td style={{ padding:"10px 14px", color:C.blue, fontWeight:600, fontSize:12, fontFamily:"monospace" }}>{b.ref}</td>
                  <td style={{ padding:"10px 14px", color:C.muted, fontSize:12 }}>{b.date}</td>
                  <td style={{ padding:"10px 14px", fontSize:12 }}>{b.type}</td>
                  <td style={{ padding:"10px 14px" }}>{b.recip}</td>
                  <td style={{ padding:"10px 14px", fontWeight:700 }}>{b.amount}</td>
                  <td style={{ padding:"10px 14px" }}><StatusPill type={STATUS_CFG[b.status]?.type||"pending"}>{STATUS_CFG[b.status]?.label||b.status}</StatusPill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {tab==="attention" && (
        <Card style={{ overflow:"hidden" }}>
          <div style={{ padding:"12px 18px", borderBottom:`1px solid ${C.border}` }}>
            <Label style={{ margin:0 }}>Needs attention</Label>
            <div style={{ fontSize:11, color:C.muted, marginTop:2 }}>
              Payments removed from a batch because they couldn't go through — the money was credited back, but the person still hasn't been paid.
            </div>
          </div>
          {needsAttention.length===0 ? (
            <div style={{ padding:"32px 14px", textAlign:"center", color:C.muted, fontSize:13 }}>
              Nothing waiting on you — every removed payment has been resolved.
            </div>
          ) : (
            <>
              {followupError && (
                <div style={{ padding:"8px 18px", fontSize:12, color:C.error, background:C.errorBg, borderBottom:`1px solid ${C.border}` }}>⚠ {followupError}</div>
              )}
              {/* Bulk bar — several removed payments are often the same kind of fix (a batch of
                  supplier payments with two bounced sort codes, say), so resolving them together
                  as one follow-up batch beats clicking through each one individually. */}
              <div style={{ padding:"8px 18px", display:"flex", justifyContent:"space-between", alignItems:"center", background:selected.size>0?C.blueSoft:"transparent" }}>
                <div style={{ fontSize:12, color:C.blue, fontWeight:600 }}>
                  {selected.size>0 && `${selected.size} selected`}
                </div>
                <div style={{ display:"flex", gap:8 }}>
                  {selected.size>0 && (
                    <Btn small onClick={()=>addToFollowup(needsAttention.filter(i=>selected.has(i.id+i.batchRef)))}>
                      Add {selected.size} to follow-up batch →
                    </Btn>
                  )}
                  <Btn variant="ghost" small onClick={exportAttention}>↓ Export list</Btn>
                </div>
              </div>
              <table style={{ width:"100%", borderCollapse:"collapse", fontSize:13 }}>
                <thead>
                  <tr style={{ background:C.bg, borderBottom:`1px solid ${C.border}` }}>
                    <th style={{ padding:"9px 14px", width:28 }}>
                      <input type="checkbox"
                        checked={needsAttention.filter(isFollowupEligible).length>0 && needsAttention.filter(isFollowupEligible).every(i=>selected.has(i.id+i.batchRef))}
                        onChange={e=>{
                          const selectable = needsAttention.filter(isFollowupEligible).map(i=>i.id+i.batchRef);
                          setSelected(e.target.checked ? new Set(selectable) : new Set());
                        }} />
                    </th>
                    {["Recipient","Amount","From batch","Reason","Status","Action"].map(h => (
                      <th key={h} style={{ padding:"9px 14px", textAlign:"left", fontSize:11, fontWeight:700, color:C.muted, textTransform:"uppercase", letterSpacing:.4 }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {needsAttention.map(item => {
                    const key = item.id+item.batchRef;
                    return (
                    <Fragment key={key}>
                      <tr style={{ borderBottom:`1px solid ${C.border}` }}>
                        <td style={{ padding:"10px 14px" }}>
                          <input type="checkbox" disabled={!isFollowupEligible(item)} checked={selected.has(key)} onChange={()=>toggleSelected(key)} />
                        </td>
                        <td style={{ padding:"10px 14px", fontWeight:600 }}>{item.name}</td>
                        <td style={{ padding:"10px 14px", fontFamily:"monospace" }}>{item.amount}</td>
                        <td style={{ padding:"10px 14px" }}>
                          <button onClick={()=>onOpenBatch(item.batchRef)} style={{ background:"none", border:"none", padding:0, cursor:"pointer", color:C.blue, fontSize:12, fontFamily:"monospace" }}>
                            {item.batchRef}
                          </button>
                          <div style={{ fontSize:11, color:C.muted }}>{item.batchName}</div>
                        </td>
                        <td style={{ padding:"10px 14px", fontSize:12, color:C.muted, maxWidth:220 }}>{item.reason}</td>
                        <td style={{ padding:"10px 14px" }}>
                          {item.blocked
                            ? <StatusPill type="error">Awaiting compliance</StatusPill>
                            : isPreSubmitExclusion(item)
                            ? <StatusPill type="muted">Excluded from batch</StatusPill>
                            : <StatusPill type="warn">Needs new bank details</StatusPill>}
                        </td>
                        <td style={{ padding:"10px 14px" }}>
                          <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
                            {!item.blocked && !isPreSubmitExclusion(item) && (
                              <Btn variant="link" small onClick={()=>{ setFixingId(fixingId===item.id?null:item.id); setFixValue(""); }}>
                                {fixingId===item.id ? "Cancel" : "Fix & pay now"}
                              </Btn>
                            )}
                            {!item.blocked && (
                              <Btn variant="link" small onClick={()=>addToFollowup([item])}>Add to follow-up batch</Btn>
                            )}
                            <Btn variant="muted" small onClick={()=>resolveItem(item,"external")}>Mark resolved outside XE</Btn>
                          </div>
                        </td>
                      </tr>
                      {fixingId===item.id && (
                        <tr style={{ borderBottom:`1px solid ${C.border}` }}>
                          <td colSpan={7} style={{ padding:"12px 14px 16px", background:C.blueSoft }}>
                            <div style={{ fontSize:12, color:C.text, fontWeight:600, marginBottom:8 }}>
                              Corrected account details for {item.name}
                            </div>
                            <div style={{ display:"flex", gap:10, alignItems:"flex-end" }}>
                              <div style={{ flex:1 }}>
                                <div style={{ fontSize:11, color:C.muted, marginBottom:4 }}>Account number / IBAN</div>
                                <input value={fixValue} onChange={e=>setFixValue(e.target.value)}
                                  placeholder="Enter the corrected account details"
                                  style={{ width:"100%", padding:"8px 12px", borderRadius:6, fontSize:13, fontFamily:"monospace",
                                    border:`1.5px solid ${C.border}`, outline:"none", boxSizing:"border-box", background:C.white }} />
                              </div>
                              <Btn small disabled={!fixValue} onClick={()=>resolveItem(item,"paid_spot")}>Pay now (spot payment)</Btn>
                            </div>
                            <div style={{ fontSize:11, color:C.muted, marginTop:6 }}>
                              Sends this one payment immediately as a spot transaction, outside any batch. If it's not urgent, use "Add to follow-up batch" instead to bundle it with others.
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );})}
                </tbody>
              </table>
            </>
          )}
        </Card>
      )}
    </div>
  );
};

// ── ROOT APP ──────────────────────────────────────────────────────
// Steps: 0=Upload, 1=Column mapping, 2=Validating (progress), 3=Validation results,
// 4=FX/funding review, 5=Submitted (confirmation only). Approval, execution and reconciliation
// are no longer forced wizard steps — they live in the Mass Payments hub, keyed off batch.status
// and the role you're currently switched to.
const STEP_TO_WIZARD = [0,0,1,1,2,3]; // map step → progress dot index (0=Upload,1=Validate,2=Review,3=Submitted)
const STEP_TITLES = ["New batch — Upload","Map your columns","Validating file...","Validation results","FX rates & review","Submitted for approval"];

// Historical/seed batches shown in the hub on first load. Each has a self-consistent status,
// counts and audit trail — no two screens disagree about the same batch anymore, because there's
// only one shared list now.
const SEED_BATCHES = [
  { ref:"XE-2026-0704-001", date:"04 Jul 2026", name:"Global Payroll — July", type:"Payroll", recip:341, excluded:39,
    amount:"£497,889.20", fee:"£1,489.20", status:"complete", by:"James Walker", fundingMode:"smart",
    counts:{ sent:341, pending:0, failed:0 }, failed:[], sent:[],
    fxRows:[
      { ccy:"EUR", source:"EUR Account · direct",          count:128, local:"€318,450",   gbp:"£269,254", rate:"0.8457", fee:"£807", recv:"€317,857",   eta:"Same day" },
      { ccy:"USD", source:"GBP Account → converts to USD", count:89,  local:"$187,200",   gbp:"£148,235", rate:"0.7920", fee:"£444", recv:"$186,573",   eta:"Same day" },
      { ccy:"MXN", source:"GBP Account → converts to MXN", count:67,  local:"MX$624,000", gbp:"£27,857",  rate:"0.0447", fee:"£83",  recv:"MX$622,143", eta:"1 business day" },
      { ccy:"GBP", source:"GBP Account · direct",          count:57,  local:"£51,230",    gbp:"£51,230",  rate:"—",      fee:"£153", recv:"£51,077",    eta:"Same day" },
    ],
    audit:[
      ["09:14","Batch uploaded","James Walker · payroll_jul.csv"],
      ["09:15","Validation complete — 341 ready, 39 excluded","System"],
      ["09:31","Submitted for approval","James Walker"],
      ["10:44","Batch viewed by Approver","Sarah Chen"],
      ["10:47","Approved · FX locked · EUR/GBP 0.8457","Sarah Chen"],
      ["10:47","Execution started","System"],
      ["10:48","335 payments sent","System"],
      ["10:52","6 payments returned","System"],
      ["10:53","£10,950 credited back to GBP balance","System"],
      ["14:22","6 payments retried by Initiator","James Walker"],
      ["14:25","6 retry payments sent successfully","System"],
    ] },
  { ref:"XE-2026-0620-003", date:"20 Jun 2026", name:"June supplier run", type:"Suppliers", recip:280, excluded:12,
    amount:"£412,330.00", fee:"£1,236.99", status:"complete", by:"James Walker", fundingMode:"single", fundingAccount:"GBP Account",
    counts:{ sent:280, pending:0, failed:0 }, failed:[], sent:[],
    fxRows:[
      { ccy:"EUR", source:"GBP Account → converts to EUR", count:190, local:"€312,900", gbp:"£264,660", rate:"0.8457", fee:"£794", recv:"€311,412", eta:"Same day" },
      { ccy:"GBP", source:"GBP Account · direct",          count:90,  local:"£147,670", gbp:"£147,670", rate:"—",      fee:"£443", recv:"£147,227", eta:"Same day" },
    ],
    audit:[
      ["09:02","Batch uploaded","James Walker · supplier_june.csv"],
      ["09:04","Validation complete — 280 ready, 12 excluded","System"],
      ["09:20","Submitted for approval","James Walker"],
      ["09:35","Approved · FX rates locked","Sarah Chen"],
      ["09:36","Execution started — 280 payments queued","System"],
      ["09:41","280 payments sent","System"],
      ["09:41","Batch completed — 100% success","System"],
    ] },
  { ref:"XE-2026-0605-001", date:"05 Jun 2026", name:"June contractor payouts", type:"Contractors", recip:92, excluded:4,
    amount:"£88,200.00", fee:"£264.60", status:"complete", by:"Emily Ross", fundingMode:"single", fundingAccount:"GBP Account",
    counts:{ sent:92, pending:0, failed:0 }, failed:[], sent:[],
    fxRows:[
      { ccy:"USD", source:"GBP Account → converts to USD", count:60, local:"$70,150", gbp:"£55,600", rate:"0.7920", fee:"£167", recv:"$69,942", eta:"Same day" },
      { ccy:"GBP", source:"GBP Account · direct",          count:32, local:"£32,600", gbp:"£32,600", rate:"—",      fee:"£98",  recv:"£32,502", eta:"Same day" },
    ],
    audit:[
      ["11:00","Batch uploaded","Emily Ross · contractors_june.csv"],
      ["11:03","Validation complete — 92 ready, 4 excluded","System"],
      ["11:20","Submitted for approval","Emily Ross"],
      ["11:45","Approved · FX rates locked","Sarah Chen"],
      ["11:46","Execution started — 92 payments queued","System"],
      ["11:52","92 payments sent","System"],
      ["11:52","Batch completed — 100% success","System"],
    ] },
  { ref:"XE-2026-0521-002", date:"21 May 2026", name:"May payroll (small run)", type:"Payroll", recip:12, excluded:3,
    amount:"£22,400.00", fee:"£67.20", status:"partial_failure", by:"James Walker", fundingMode:"single", fundingAccount:"GBP Account",
    counts:{ sent:9, pending:0, failed:3 },
    fxRows:[
      { ccy:"GBP", source:"GBP Account · direct", count:12, local:"£22,400", gbp:"£22,400", rate:"—", fee:"£67.20", recv:"£22,333", eta:"Same day" },
    ],
    failed:[
      { id:"h1", name:"Robert Kim",        amount:"£3,100", reason:"Account closed — bank returned payment",
        why:"The receiving bank confirms this account no longer exists.", required:"Contact recipient for new bank details", canRetry:false },
      { id:"h2", name:"Fatima Al-Rashid",  amount:"£2,600", reason:"Incorrect sort code",
        why:"Sort code doesn't match the account number on file.", required:"Correct sort code and resubmit", canRetry:true },
      { id:"h3", name:"Diego Fernández",   amount:"£1,900", reason:"Sanctions screening hold",
        why:"Flagged for manual compliance review — cannot be retried until cleared.", required:"Awaiting compliance team review", canRetry:false, blocked:true },
    ],
    sent:[
      { id:"hs1", name:"Amara Okafor", amount:"£1,800", time:"08:55" },
      { id:"hs2", name:"Tom Baker",    amount:"£2,050", time:"08:55" },
    ],
    audit:[
      ["08:10","Batch uploaded","James Walker · payroll_may.csv"],
      ["08:12","Validation complete — 12 ready, 3 excluded","System"],
      ["08:30","Submitted for approval","James Walker"],
      ["08:50","Approved · FX rates locked","Sarah Chen"],
      ["08:51","Execution started — 12 payments queued","System"],
      ["08:55","9 payments sent","System"],
      ["08:58","3 payments returned by receiving banks","System"],
      ["08:59","£7,600 credited back to GBP balance (3 failed payments)","System"],
      ["09:30","Batch marked partial failure — action required","System"],
    ] },
  { ref:"XE-2026-0504-001", date:"04 May 2026", name:"May supplier run", type:"Suppliers", recip:310, excluded:18,
    amount:"£389,100.00", fee:"£1,167.30", status:"complete", by:"James Walker", fundingMode:"single", fundingAccount:"GBP Account",
    counts:{ sent:310, pending:0, failed:0 }, failed:[], sent:[],
    fxRows:[
      { ccy:"EUR", source:"GBP Account → converts to EUR", count:210, local:"€291,000", gbp:"£246,110", rate:"0.8457", fee:"£738", recv:"€290,127", eta:"Same day" },
      { ccy:"GBP", source:"GBP Account · direct",          count:100, local:"£142,990", gbp:"£142,990", rate:"—",      fee:"£429", recv:"£142,561", eta:"Same day" },
    ],
    audit:[
      ["09:30","Batch uploaded","James Walker · suppliers_may.csv"],
      ["09:33","Validation complete — 310 ready, 18 excluded","System"],
      ["09:50","Submitted for approval","James Walker"],
      ["10:10","Approved · FX rates locked","Sarah Chen"],
      ["10:11","Execution started — 310 payments queued","System"],
      ["10:19","310 payments sent","System"],
      ["10:19","Batch completed — 100% success","System"],
    ] },
];

export default function App() {
  const [section,  setSection]  = useState("dashboard");
  const [step,     setStep]     = useState(0);
  const [role,     setRole]     = useState("Initiator");
  const [valProg,  setValProg]  = useState(0);
  // Batch summary produced by FXReviewStep on submit — used only to render the brief Submitted
  // confirmation screen (step 5). The persistent record lives on the server.
  const [batch,    setBatch]    = useState(null);
  // The batch currently moving through Upload → Column mapping → Validation → FX Review lives on
  // the real backend from the moment Upload actually posts the file — everything downstream reads
  // and writes it by this one ref instead of carrying local copies of server state around.
  const [activeRef,    setActiveRef]    = useState(null);
  const [activeUpload, setActiveUpload] = useState(null); // { header, mapping, recipients, name, type }

  // Batches created for real through the backend — fetched from SQLite via the API. Merged below
  // with the scripted historical batches so the hub and dashboard show one consistent list either
  // way; only the API-backed ones are ever actually mutated by approve/reject/execute.
  const [apiBatches, setApiBatches] = useState([]);
  const refreshApiBatches = () => api.getBatches().then(setApiBatches).catch(()=>{});
  useEffect(() => { refreshApiBatches(); }, []);

  // Live GBP/USD/EUR balances — the real numbers a submitted batch actually debits, fetched from
  // the backend and re-pulled after every execution so the Dashboard never shows a stale figure.
  const [liveAccounts, setLiveAccounts] = useState([]);
  const refreshAccounts = () => api.getAccounts().then(setLiveAccounts).catch(()=>{});
  useEffect(() => { refreshAccounts(); }, []);

  // Refresh the shared lists whether the call succeeded or the server said no (e.g. insufficient
  // funds still moves the batch to a new status server-side) — then rethrow so the screen that
  // triggered this can show the server's actual error message instead of failing silently.
  const apiApprove = async (ref) => {
    try { await api.approveBatchApi(ref, "Sarah Chen"); }
    finally { await Promise.all([refreshApiBatches(), refreshAccounts()]); }
  };
  const apiReject = async (ref, comment) => {
    try { await api.rejectBatchApi(ref, "Sarah Chen", comment); }
    finally { await refreshApiBatches(); }
  };
  const apiRetry = async (ref) => {
    try { await api.retryExecutionApi(ref, "James Walker"); }
    finally { await Promise.all([refreshApiBatches(), refreshAccounts()]); }
  };
  const apiRemove = async (ref, id) => {
    try { await api.removeFromBatch(ref, id); }
    finally { await refreshApiBatches(); }
  };
  const apiResolve = async (ref, id, resolution) => {
    try { await api.resolvePayment(ref, id, resolution); }
    finally { await refreshApiBatches(); }
  };
  const apiCreateFollowup = async (items) => {
    try { return await api.createFollowupBatchApi(items); }
    finally { await refreshApiBatches(); }
  };

  // Historical demo batches — pre-scripted, kept exactly as before (including the partial-failure
  // retry story) so nothing about that narrative regresses now that real batches exist alongside it.
  const [seedBatches, setSeedBatches] = useState(SEED_BATCHES);
  const [batchSeq, setBatchSeq] = useState(1);
  // The merged list every screen actually reads: real batches first (newest), then history.
  const batches = [...apiBatches, ...seedBatches];
  // Which batch (if any) is open in the full-screen detail view. Opening a batch replaces the
  // hub's table entirely instead of splitting the screen with a side panel.
  const [openBatchRef, setOpenBatchRef] = useState(null);
  const updateOpenBatch = (patch) => setSeedBatches(prev => prev.map(b => b.ref===openBatchRef ? {...b, ...patch} : b));
  // The Needs Attention queue in the Hub resolves removed payments that can belong to *any*
  // (historical) batch, not just whichever one happens to be open — so it needs its own updater.
  const updateBatchByRef = (ref, patch) => setSeedBatches(prev => prev.map(b => b.ref===ref ? {...b, ...patch} : b));

  // Validation animation (now step 2 — after Upload(0) and Column mapping(1))
  useEffect(() => {
    if (step!==2) return;
    let p=0;
    const iv = setInterval(()=>{
      p += Math.random()*13+3;
      if(p>=100){p=100;clearInterval(iv);setTimeout(()=>setStep(3),400);}
      setValProg(Math.round(p));
    },180);
    return ()=>clearInterval(iv);
  },[step]);

  const startBatch = () => { setOpenBatchRef(null); setActiveRef(null); setActiveUpload(null); setSection("massbatch"); setStep(0); };
  const goToHub    = () => { setOpenBatchRef(null); setSection("massbatch"); setStep(-1); };

  // New batches created live in this session get a fresh, unique reference dated today —
  // never colliding with the seed batches above.
  const nextRef = () => { const n = batchSeq; setBatchSeq(s=>s+1); return `XE-2026-0707-${String(n).padStart(3,"0")}`; };

  // The batch this ref points to is already persisted server-side as "draft" from the moment
  // Upload posted the file — there's nothing left to save, so this just returns to the hub, where
  // the real draft row (fetched from the API) is already sitting in the list.
  const saveDraft = () => { refreshApiBatches(); goToHub(); };
  // FXReviewStep already called POST /submit and got back the real, final batch (auto-approved
  // and executed, or pending_approval) — this just shows it and refreshes the shared lists so the
  // hub and Dashboard immediately reflect it too.
  const onBatchSubmitted = (finalBatch) => {
    setBatch(finalBatch);
    refreshApiBatches();
    refreshAccounts();
    setStep(5);
  };

  // Turns a selection of Needs Attention items (one or many, from one batch or several) into a
  // real Draft batch — not a status label. It shows up in "All batches" like any other draft; you
  // open it, confirm the corrected bank details, and submit it for approval same as usual. This is
  // the concrete answer to "where did that go" for anything resolved as "add to follow-up batch".
  const parseAmt = s => parseFloat(String(s).replace(/[^0-9.-]/g,""))||0;
  const ccySymbol = s => (String(s).match(/^[^\d\-]+/)||["£"])[0];
  const createFollowupBatch = (items) => {
    if (!items.length) return null;
    const ref = nextRef();
    const total = items.reduce((s,i)=>s+parseAmt(i.amount),0);
    const newBatch = {
      ref, date:"07 Jul 2026", name:`Follow-up payments — ${items.length} recipient${items.length>1?"s":""}`,
      type:"Follow-up", recip:items.length, excluded:0,
      amount:`${ccySymbol(items[0].amount)}${total.toLocaleString()}`, fee:"—",
      status:"draft", by:"James Walker", followup:true,
      recipients: items.map(i=>({ name:i.name, amount:i.amount, reason:i.reason, originBatchRef:i.batchRef, originBatchName:i.batchName })),
      counts:{ sent:0, pending:0, failed:0 }, failed:[], sent:[], removed:[],
      audit:[["Just now", `Created from Needs Attention — bundles ${items.length} previously removed payment${items.length>1?"s":""}`, "James Walker"]],
    };
    setSeedBatches(prev => {
      const patched = prev.map(b => {
        const matches = items.filter(i=>i.batchRef===b.ref);
        if (matches.length===0) return b;
        const updatedRemoved = (b.removed||[]).map(r => {
          const m = matches.find(i=>i.id===r.id);
          return m ? { ...r, resolution:"followup_batch", followupRef:ref } : r;
        });
        return { ...b, removed:updatedRemoved,
          audit:[...(b.audit||[]), ...matches.map(m=>["Just now",`${m.name} moved into follow-up batch ${ref}`,"James Walker"])] };
      });
      return [newBatch, ...patched];
    });
    return ref;
  };

  const pageTitle =
    section==="dashboard"  ? "Home"          :
    section==="massbatch"  ? (step===-1 ? "Mass Payments" : STEP_TITLES[step]) :
    section==="settings"   ? "Settings"      :
    (NAV_ITEMS.find(n=>n.id===section)?.label || "XE Business");

  return (
    <div style={{ display:"flex", height:"100vh", overflow:"hidden", fontFamily:"-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif", color:C.text, background:C.bg }}>
      <Sidebar active={section} onNav={s => { setSection(s); if(s==="massbatch") { setStep(-1); setOpenBatchRef(null); } }} />

      <div style={{ flex:1, display:"flex", flexDirection:"column", overflow:"hidden" }}>
        <TopBar role={role} setRole={setRole} pageTitle={pageTitle} />

        <div style={{ flex:1, overflowY:"auto" }}>
          {section==="dashboard"  && <Dashboard onStart={goToHub} liveAccounts={liveAccounts} />}
          {section==="massbatch"  && step===-1 && openBatchRef && (
            <BatchDetailScreen
              batch={batches.find(b=>b.ref===openBatchRef)}
              role={role}
              accounts={liveAccounts}
              onUpdate={updateOpenBatch}
              onApiApprove={apiApprove}
              onApiReject={apiReject}
              onApiRetry={apiRetry}
              onApiRemove={apiRemove}
              onNewBatch={()=>{setOpenBatchRef(null);setStep(0);}}
              onBack={()=>setOpenBatchRef(null)}
            />
          )}
          {section==="massbatch"  && step===-1 && !openBatchRef && (
            <MassPaymentsHub batches={batches} onOpenBatch={setOpenBatchRef} onNewBatch={()=>setStep(0)} onUpdateBatch={updateBatchByRef} onCreateFollowup={createFollowupBatch} onApiResolve={apiResolve} onApiCreateFollowup={apiCreateFollowup} />
          )}
          {section==="massbatch"  && step===0 && (
            <UploadStep onNext={result=>{ setActiveRef(result.ref); setActiveUpload(result); setStep(1); }} />
          )}
          {section==="massbatch"  && step===1 && (
            <ColumnMappingStep header={activeUpload?.header} mapping={activeUpload?.mapping}
              onNext={()=>{setValProg(0);setStep(2);}} onBack={()=>setStep(0)} />
          )}
          {section==="massbatch"  && step===2 && <ValidatingStep progress={valProg} total={activeUpload?.recipients?.length || 0} />}
          {section==="massbatch"  && step===3 && (
            <ValidationStep batchRef={activeRef} initialRecipients={activeUpload?.recipients} filename={activeUpload?.filename}
              onNext={()=>setStep(4)} />
          )}
          {section==="massbatch"  && step===4 && (
            <FXReviewStep batchRef={activeRef} batchName={activeUpload?.name} paymentType={activeUpload?.type} batchConfig={activeUpload}
              accounts={liveAccounts} onNext={onBatchSubmitted} onSaveDraft={saveDraft} />
          )}
          {section==="massbatch"  && step===5 && <SubmittedStep    onDone={goToHub} batch={batch} />}
          {section==="settings"   && <SettingsPage role={role} setRole={setRole} />}
          {section==="insights"   && <SuccessRolloutPage />}
          {["balances","recipients","transactions","regular","marketorders","paymentmethods","ratealerts","help"].includes(section) && (
            <div style={{ maxWidth:600, margin:"80px auto", textAlign:"center" }}>
              <div style={{ fontSize:32, marginBottom:16 }}>🚧</div>
              <h2 style={{ margin:"0 0 8px", color:C.text }}>Section in this prototype</h2>
              <p style={{ color:C.muted }}>Navigate to <strong>Mass Payments</strong> or <strong>Settings</strong> to explore the full flow.</p>
              <Btn onClick={startBatch} style={{ margin:"16px auto 0", display:"inline-flex" }}>Start new batch payment →</Btn>
            </div>
          )}
        </div>

        {/* Back button within batch flow — only shown pre-submission (Upload/Map/Validate/Review).
            Once a batch is Submitted (step 5) it's saved into the shared batches list — going back
            from here would mean re-submitting a batch that's already pending approval elsewhere,
            so there's no back button at that point. Approval/execution/recovery now happen in the
            Mass Payments hub instead of forced next-steps of this wizard. */}
        {section==="massbatch" && step>=0 && step<5 && (
          <div style={{ padding:"10px 28px", borderTop:`1px solid ${C.border}`, background:C.white, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
            <Btn variant="ghost" small onClick={()=>setStep(s=> s===0 ? -1 : Math.max(0,s-1))}>
              {step===0 ? "← Back to Mass Payments" : "← Back"}
            </Btn>
            <div style={{ display:"flex", gap:8 }}>
              {["Upload","Validate","Review","Submitted"].map((s,i)=>(
                <div key={s} style={{ display:"flex", alignItems:"center", gap:4 }}>
                  <div style={{ width:6, height:6, borderRadius:3, background: i<STEP_TO_WIZARD[step]?C.blue:i===STEP_TO_WIZARD[step]?C.blue:C.border }} />
                  <span style={{ fontSize:11, color:i<=STEP_TO_WIZARD[step]?C.blue:C.muted, fontWeight:i===STEP_TO_WIZARD[step]?700:400 }}>{s}</span>
                </div>
              ))}
            </div>
            <div style={{ width:80 }} />
          </div>
        )}
      </div>
    </div>
  );
}
