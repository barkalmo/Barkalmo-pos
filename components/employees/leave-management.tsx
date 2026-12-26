"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

type Employee = { membershipId: string; user: { displayName: string; email: string } };
type LeaveRequest = {
  id: string; membershipId: string; employee: { displayName: string; email: string };
  leaveType: string; startDate: string; endDate: string; reason: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  reviewNote: string | null; createdAt: string;
};
const leaveTypes = [["ANNUAL","Annual"],["SICK","Sick"],["UNPAID","Unpaid"],["MATERNITY","Maternity"],["PATERNITY","Paternity"],["COMPASSIONATE","Compassionate"],["OTHER","Other"]];

export function LeaveManagement({ organizationSlug, branchId }: { organizationSlug: string; branchId: string }) {
  const base = useMemo(() => `/api/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}`, [organizationSlug, branchId]);
  const [employees,setEmployees]=useState<Employee[]>([]);
  const [requests,setRequests]=useState<LeaveRequest[]>([]);
  const [membershipId,setMembershipId]=useState("");
  const [leaveType,setLeaveType]=useState("ANNUAL");
  const [startDate,setStartDate]=useState("");
  const [endDate,setEndDate]=useState("");
  const [reason,setReason]=useState("");
  const [reviewNotes,setReviewNotes]=useState<Record<string,string>>({});
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");

  const load=useCallback(async()=>{
    try {
      const [leaveResponse,employeeResponse]=await Promise.all([
        fetch(`${base}/leave`,{cache:"no-store"}),
        fetch(`${base}/employees?page=1`,{cache:"no-store"}),
      ]);
      setError("");
      const leaveData=await leaveResponse.json();
      if(!leaveResponse.ok) throw new Error(leaveData.error||"You do not have permission to view leave requests.");
      const employeeData=await employeeResponse.json();
      setRequests(Array.isArray(leaveData.requests)?leaveData.requests:[]);
      if(employeeResponse.ok){
        const roster=Array.isArray(employeeData.employees)?employeeData.employees:[];
        setEmployees(roster);
        if(!membershipId&&roster[0]) setMembershipId(roster[0].membershipId);
      } else setEmployees([]);
    } catch(caught){setError(caught instanceof Error?caught.message:"Unable to load leave management.");}
    finally{setLoading(false);}
  },[base,membershipId]);
  useEffect(()=>{void Promise.resolve().then(load);},[load]);

  async function createRequest(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();setBusy(true);setError("");setNotice("");
    try{
      const response=await fetch(`${base}/leave`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({membershipId,leaveType,startDate,endDate,reason})});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Leave request could not be created.");
      setStartDate("");setEndDate("");setReason("");setNotice("Leave request recorded.");await load();
    }catch(caught){setError(caught instanceof Error?caught.message:"Unable to create leave request.");}
    finally{setBusy(false);}
  }
  async function reviewRequest(id:string,status:"APPROVED"|"REJECTED"){
    setBusy(true);setError("");setNotice("");
    try{
      const response=await fetch(`${base}/leave/${encodeURIComponent(id)}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({status,reviewNote:reviewNotes[id]||""})});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Leave request could not be reviewed.");
      setNotice(status==="APPROVED"?"Leave request approved.":"Leave request rejected.");await load();
    }catch(caught){setError(caught instanceof Error?caught.message:"Unable to review leave request.");}
    finally{setBusy(false);}
  }

  const pending=requests.filter(item=>item.status==="PENDING").length;
  return <main className="leave-admin">
    <header className="leave-admin-header">
      <div><Link href={`/organizations/${encodeURIComponent(organizationSlug)}/branches/${encodeURIComponent(branchId)}/employees`} className="employee-back">← Employee administration</Link><p className="employee-eyebrow">PEOPLE & ACCESS</p><h1>Leave management</h1><p>Record branch leave requests and review pending decisions.</p></div>
      <button type="button" className="employee-refresh" onClick={()=>{setLoading(true);void load();}} disabled={loading||busy}>↻ Refresh</button>
    </header>
    {error&&<div className="employee-alert employee-alert-error" role="alert">{error}</div>}
    {notice&&<div className="employee-alert employee-alert-success" role="status">{notice}</div>}
    <section className="leave-summary">
      <div><span className="employee-eyebrow">ALL REQUESTS</span><strong>{requests.length}</strong></div>
      <div><span className="employee-eyebrow">AWAITING REVIEW</span><strong>{pending}</strong></div>
      <div><span className="employee-eyebrow">APPROVED</span><strong>{requests.filter(item=>item.status==="APPROVED").length}</strong></div>
    </section>
    <section className="employee-panel leave-create-panel">
      <div className="employee-panel-heading"><div><span className="employee-eyebrow">NEW RECORD</span><h2>Record leave request</h2></div></div>
      <p className="employee-muted">A manager with leave management permission can record a request for an active employee assigned to this branch.</p>
      {employees.length===0?<p className="employee-empty">No employee roster is available. Employee-read permission and an active branch roster are required to create a request.</p>:<form className="leave-form" onSubmit={createRequest}>
        <label>Employee<select required value={membershipId} onChange={event=>setMembershipId(event.target.value)}><option value="">Choose employee</option>{employees.map(employee=><option key={employee.membershipId} value={employee.membershipId}>{employee.user.displayName} · {employee.user.email}</option>)}</select></label>
        <label>Leave type<select value={leaveType} onChange={event=>setLeaveType(event.target.value)}>{leaveTypes.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
        <label>Start date<input type="date" required value={startDate} onChange={event=>setStartDate(event.target.value)}/></label>
        <label>End date<input type="date" required min={startDate||undefined} value={endDate} onChange={event=>setEndDate(event.target.value)}/></label>
        <label className="leave-reason">Reason (optional)<input maxLength={500} value={reason} onChange={event=>setReason(event.target.value)} placeholder="Add a short note"/></label>
        <button className="employee-primary" type="submit" disabled={busy||!membershipId||!startDate||!endDate||endDate<startDate}>{busy?"Saving…":"Record request"}</button>
      </form>}
    </section>
    <section className="employee-panel leave-list-panel">
      <div className="employee-panel-heading"><div><span className="employee-eyebrow">BRANCH RECORDS</span><h2>Leave requests <span>{requests.length}</span></h2></div></div>
      {loading?<p className="employee-muted">Loading leave records…</p>:requests.length===0?<p className="employee-empty">No leave requests have been recorded for this branch.</p>:<div className="employee-table-wrap"><table><thead><tr><th>Employee</th><th>Type</th><th>Dates</th><th>Status</th><th>Review</th></tr></thead><tbody>
        {requests.map(item=><tr key={item.id}>
          <td><strong>{item.employee.displayName}</strong><small>{item.employee.email}</small></td>
          <td>{leaveTypes.find(([value])=>value===item.leaveType)?.[1]||item.leaveType}</td>
          <td>{item.startDate} – {item.endDate}<small>{item.reason||"No reason supplied"}</small></td>
          <td><span className={`employee-status employee-status-${item.status.toLowerCase()}`}>{item.status.toLowerCase()}</span></td>
          <td>{item.status==="PENDING"?<div className="leave-review"><input aria-label={`Review note for ${item.employee.displayName}`} maxLength={500} placeholder="Optional note" value={reviewNotes[item.id]||""} onChange={event=>setReviewNotes(current=>({...current,[item.id]:event.target.value}))}/><div><button type="button" className="employee-primary" disabled={busy} onClick={()=>void reviewRequest(item.id,"APPROVED")}>Approve</button><button type="button" className="employee-danger-link" disabled={busy} onClick={()=>void reviewRequest(item.id,"REJECTED")}>Reject</button></div></div>:<small>{item.reviewNote||"—"}</small>}</td>
        </tr>)}
      </tbody></table></div>}
    </section>
    <p className="employee-footnote">Leave actions are permission-checked by the server and written to the audit trail. This screen records and reviews requests; it does not calculate leave balances or payroll deductions.</p>
  </main>;
}
