"use client";
import { useEffect, useState } from "react";
import { StaffEnquiryForm, type WhatsAppConversion } from "./StaffEnquiryForm";
import { cabApi } from "@/lib/cab/client";

type Enquiry = { bookingId?:string|null; id: string; customer: string; phone: string; email: string; status: string; createdAt: string };
type Result = { items: Enquiry[]; total: number; size: number; messages: { at: string; type: string; text: string }[] };
const date = (value: string) => new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST";

export function InboxEnquiries({role,onBooking}:{role:string;onBooking:(id:string)=>void}) {
  const [conversion,setConversion]=useState<WhatsAppConversion>(),[linked,setLinked]=useState("unlinked");
  const [q, setQ] = useState(""), [page, setPage] = useState(1), [data, setData] = useState<Result>(), [detail, setDetail] = useState<Result>(), [id, setId] = useState(""), [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams(id ? { id } : { q, linked, page: String(page) });
      void cabApi<Result>("admin/operations-enquiries?" + params, { signal: abort.signal }).then(result => {
        if (!abort.signal.aborted) { if (id) setDetail(result); else setData(result); setError(""); }
      }).catch(e => { if (!abort.signal.aborted) setError(e.message); });
    }, 250);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [q, page, id, linked]);
  return <>
    <p className="cb-note">Incoming messages from the existing WhatsApp integration. Review the original message, then complete trip details to create a request. A linked enquiry opens its existing booking.</p>
    <label>Booking link<select value={linked} onChange={e=>{setLinked(e.target.value);setPage(1);setData(undefined);setId("");setDetail(undefined);}}><option value="unlinked">Incoming / unlinked</option><option value="linked">Linked to booking</option><option value="all">All WhatsApp enquiries</option></select></label><label>Enquiry reference, customer or phone<input maxLength={100} value={q} onChange={e => { setQ(e.target.value); setPage(1); setData(undefined); setId(""); setDetail(undefined); }}/></label>
    {error && <p role="alert" className="cb-alert">{error}</p>}
    {!data ? !error && <p role="status">Loading enquiries...</p> : <>
      <p>{data.total} stored WhatsApp enquiries</p>
      {data.items.map(item => <article className="cb-main-card" key={item.id}>
        <strong>{item.phone}</strong><p>{item.customer === "WhatsApp customer" ? "Name not provided" : item.customer} / {date(item.createdAt)}</p>
        <p>{item.id} / {item.status}</p>{item.bookingId&&<button className="cb-btn" onClick={()=>onBooking(item.bookingId!)}>Open cab enquiry {item.bookingId}</button>}<button className="cb-btn" onClick={() => { setId(item.id); setDetail(undefined); }}>Review messages</button>
      </article>)}
      {!data.items.length && <p>No enquiries match your search.</p>}
      <div className="cb-actions"><button className="cb-btn" disabled={page === 1} onClick={() => { setPage(p => p - 1); setData(undefined); setId(""); setDetail(undefined); }}>Previous</button><span>Page {page} of {Math.max(1, Math.ceil(data.total / data.size))}</span><button className="cb-btn" disabled={page * data.size >= data.total} onClick={() => { setPage(p => p + 1); setData(undefined); setId(""); setDetail(undefined); }}>Next</button></div>
    </>}
    {conversion&&<StaffEnquiryForm conversion={conversion} onClose={()=>setConversion(undefined)} onCreated={bookingId=>{setConversion(undefined);onBooking(bookingId);}}/>}
    {id && <section className="cb-main-card" aria-label="Enquiry details"><button className="cb-btn" onClick={() => { setId(""); setDetail(undefined); }}>Close enquiry</button>{!detail ? <p role="status">Loading messages...</p> : !detail.items.length ? <p>Enquiry is no longer available.</p> : <>
      <h3>{detail.items[0].id}</h3><p>{detail.items[0].phone} / {detail.items[0].email || "Email not provided"}</p>
      {detail.items[0].bookingId?<button className="cb-btn" onClick={()=>onBooking(detail.items[0].bookingId!)}>Open cab enquiry {detail.items[0].bookingId}</button>:["OWNER","DISPATCHER"].includes(role)&&<button className="cb-btn cb-primary" onClick={()=>setConversion({...detail.items[0],messages:detail.messages})}>Convert to cab enquiry</button>}<p>Original and recent received messages (up to 51). Media contents are not loaded.</p>
      {detail.messages.map((message, i) => <article key={i}><small>{date(message.at)} / {message.type}</small><p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{message.text || "No text stored for this message."}</p></article>)}
      {!detail.messages.length && <p>No stored messages available.</p>}
    </>}</section>}
  </>;
}
