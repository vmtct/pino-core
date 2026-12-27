import {describe,it,expect} from "vitest";
import {calculateDailySalary,type SalaryDayInput,type SalaryAssignment} from "../src/modules/workforce/domain/daily-salary";
const date="2026-10-20";
const window=(start:string,end:string,sourceIds=["class-A"])=>({
  startsLocal:date+"T"+start,endsLocal:date+"T"+end,sourceIds,
});
const assignment=(coverageMode:SalaryAssignment["coverageMode"]="FULL_SHIFT",windows=[window("18:00","21:00")]):SalaryAssignment=>({
  id:"assignment-a",status:"ACTIVE",coverageMode,reconciliationRequired:false,windows,
});
const presence=(start="18:00",end:string|null="21:00",id="check-a")=>({
  id,assignmentId:"assignment-a" as string|null,status:end===null?"OPEN" as const:"CLOSED" as const,
  checkInAt:date+"T"+start+":00+07:00",
  checkOutAt:end===null?null:date+"T"+end+":00+07:00",correctionId:null as string|null,
});
const base:SalaryDayInput={
  staffMemberId:"staff-1",centerId:"center-1",workDate:date,timeZone:"Asia/Ho_Chi_Minh",
  assignments:[assignment()],sessions:[presence()],
  hourlyRate:{id:"comp-1",effectiveFrom:"2026-10-01",version:1,amountMinor:25_000},
};
const calc=(patch:Partial<SalaryDayInput>={})=>calculateDailySalary({...base,...patch});
describe("PAP-800 daily salary rounding and source safety",()=>{
  it("pays full 18–21 without going above reference when staff is early/late outside",()=>{
    expect(calc().paidMinutes).toBe(180);
    expect(calc().amountMinor).toBe(75_000);
    expect(calc({sessions:[presence("17:45","21:15")]})).toMatchObject({status:"READY",paidMinutes:180,amountMinor:75_000});
  });
  it("late arrival ceilings and early leave floors to 15 minutes",()=>{
    const row=calc({sessions:[presence("18:01","20:59")]});
    expect(row).toMatchObject({status:"READY",paidMinutes:150,amountMinor:62_500});
    expect(row.payableIntervals).toEqual([{
      startsAt:"2026-10-20T11:15:00.000Z",endsAt:"2026-10-20T13:45:00.000Z",
    }]);
    expect(calc({sessions:[presence("18:15","20:45")]}).paidMinutes).toBe(150);
  });
  it("a classroom window pays earliest start to latest end including gaps",()=>{
    const a=assignment("CLASSROOM_TIME",[
      window("18:30","19:00",["lesson-1"]),window("19:30","20:00",["lesson-2"]),
    ]);
    const row=calc({assignments:[a],sessions:[presence("18:30","20:00")]});
    expect(row).toMatchObject({paidMinutes:90,amountMinor:37_500,status:"READY"});
    expect(row.coverageSourceIds).toEqual(["lesson-1","lesson-2"]);
  });
  it("custom range bounds pay at intended hours, not the full shift",()=>{
    const a=assignment("CUSTOM_RANGE",[window("18:30","20:00",["custom"])]);
    expect(calc({assignments:[a],sessions:[presence("18:00","21:00")]}))
      .toMatchObject({paidMinutes:90,amountMinor:37_500});
  });
  it("with non-quarter reference edges, rounds relative to schedule boundary",()=>{
    const a=assignment("CUSTOM_RANGE",[window("18:10","19:40")]);
    expect(calc({assignments:[a],sessions:[presence("18:11","19:39")]}))
      .toMatchObject({paidMinutes:60,amountMinor:25_000});
  });
  it("unions overlapping Timekeeping sessions and rounds daily amount once",()=>{
    const rows=[presence("18:00","19:00","a"),presence("18:30","20:00","b")];
    expect(calc({sessions:rows})).toMatchObject({paidMinutes:120,amountMinor:50_000});
    const two=[presence("18:00","18:15","a"),presence("18:30","18:45","b")];
    const rounded=calc({sessions:two,hourlyRate:{id:"comp",effectiveFrom:date,version:1,amountMinor:1002}});
    expect(rounded).toMatchObject({paidMinutes:30,amountMinor:501});
  });
  it("exhaustively rounds minute-boundary arrivals and departures without overpayment",()=>{
    // Independent oracle: 18:00-21:00 scheduled, late ceil 15', early floor 15'.
    const stamp=(minutes:number)=>`${String(18+Math.floor(minutes/60)).padStart(2,"0")}:${String(minutes%60).padStart(2,"0")}`;
    for(let arrival=0;arrival<=180;arrival++){
      for(let departure=arrival+1;departure<=180;departure++){
        const expected=Math.max(0,Math.floor(departure/15)*15-Math.ceil(arrival/15)*15);
        const result=calc({sessions:[presence(stamp(arrival),stamp(departure))]});
        expect(result.status).toBe("READY");
        expect(result.paidMinutes).toBe(expected);
        expect(result.amountMinor).toBe(Math.floor((expected*25_000+30)/60));
      }
    }
  });
  it("OPEN attendance remains pending even with previous closed session",()=>{
    expect(calc({sessions:[presence("18:00","19:00","a"),presence("19:00",null,"b")]}))
      .toMatchObject({status:"PENDING_CHECKOUT",amountMinor:null,paidMinutes:null});
  });
  it("never turns missing attendance, assignment or rate into a settled zero",()=>{
    expect(calc({sessions:[]})).toMatchObject({status:"NO_ATTENDANCE",amountMinor:null});
    expect(calc({assignments:[]})).toMatchObject({status:"NO_ASSIGNMENT",amountMinor:null});
    expect(calc({hourlyRate:null})).toMatchObject({status:"RATE_MISSING",eligibleMinutes:180,paidMinutes:null,amountMinor:null});
  });
  it("forces reconciliation for cancelled assignment, orphan attendance or bad zone",()=>{
    expect(calc({assignments:[{...assignment(),status:"CANCELLED"}]}).status).toBe("RECONCILIATION_REQUIRED");
    expect(calc({sessions:[{...presence(),assignmentId:null}]}).status).toBe("RECONCILIATION_REQUIRED");
    expect(calc({assignments:[{...assignment(),reconciliationRequired:true}]}).status).toBe("RECONCILIATION_REQUIRED");
    expect(calc({timeZone:"Europe/London"}).status).toBe("RECONCILIATION_REQUIRED");
  });
  it("rejects dates and impossible timestamps instead of inventing paid minutes",()=>{
    expect(()=>calc({workDate:"2026-02-30"})).toThrow("DAILY_SALARY_INVALID_WORK_DATE");
    expect(calc({sessions:[{...presence(),checkOutAt:"not-time"}]}).status).toBe("RECONCILIATION_REQUIRED");
    expect(calc({assignments:[assignment("FULL_SHIFT",[window("21:00","18:00")])]}).status).toBe("RECONCILIATION_REQUIRED");
  });
  it("uses effective-date rate, correction and stable sorted sources",()=>{
    const row=calc({sessions:[{...presence("18:15","21:00"),correctionId:"corr-2"}]});
    expect(row).toMatchObject({
      status:"READY",paidMinutes:165,amountMinor:68_750,
      correctionIds:["corr-2"],rateEntryId:"comp-1",rateVersion:1,
      calculationVersion:"PAP-800-v1",
    });
    expect(calc({hourlyRate:{id:"future",amountMinor:40_000,effectiveFrom:"2026-11-01",version:1}}).status)
      .toBe("RECONCILIATION_REQUIRED");
  });
});
