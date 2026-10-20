import {describe,expect,it} from "vitest";
import {validatePayrollPeriod,overlapsPayrollPeriod,assertPeriodDateEditable,isCalendarDate,type PayrollPeriod} from "../src/modules/workforce/domain/payroll-period";
const base: PayrollPeriod={id:"p1",centerId:"c1",name:"Kỳ 10",startDate:"2026-10-01",endDate:"2026-10-15",status:"ACTIVE"};
describe("PAP-804 manual payroll periods",()=>{
 it("accepts cross-month inclusive periods",()=>expect(validatePayrollPeriod({name:"  Kỳ 1 ",startDate:"2026-10-20",endDate:"2026-11-05"})).toEqual({name:"Kỳ 1",startDate:"2026-10-20",endDate:"2026-11-05"}));
 it("rejects nonexistent dates and reversed range",()=>{for(const d of ["2026-02-30","2026-13-01","2026-2-01","0000-01-01"])expect(isCalendarDate(d)).toBe(false);expect(()=>validatePayrollPeriod({name:"x",startDate:"2026-11-01",endDate:"2026-10-01"})).toThrow("PAYROLL_PERIOD_DATE_INVALID")});
 it("rejects blank and oversized names",()=>{for(const name of ["  ","a".repeat(121)])expect(()=>validatePayrollPeriod({name,startDate:"2026-10-01",endDate:"2026-10-01"})).toThrow("PAYROLL_PERIOD_NAME_INVALID")});
 it("rejects inclusive shared boundary and nested range",()=>{expect(overlapsPayrollPeriod({...base,startDate:"2026-10-15",endDate:"2026-10-20"},[base])).toBe(true);expect(overlapsPayrollPeriod({...base,startDate:"2026-10-02",endDate:"2026-10-03"},[base])).toBe(true)});
 it("allows adjacent non-overlapping and other-center dates",()=>{expect(overlapsPayrollPeriod({...base,startDate:"2026-10-16",endDate:"2026-10-20"},[base])).toBe(false);expect(overlapsPayrollPeriod({...base,centerId:"c2"},[base])).toBe(false)});
 it("ignores archived periods and excludes self on update",()=>{expect(overlapsPayrollPeriod(base,[{...base,status:"ARCHIVED"}])).toBe(false);expect(overlapsPayrollPeriod(base,[base],"p1")).toBe(false)});
 it("locks period dates after first employee finalize",()=>{expect(()=>assertPeriodDateEditable(0)).not.toThrow();expect(()=>assertPeriodDateEditable(1)).toThrow("PAYROLL_PERIOD_DATES_LOCKED")});
});
