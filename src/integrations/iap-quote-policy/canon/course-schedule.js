import {validDate,formatDue} from './payment-policy.js';
// Schedule is quote-specific, never inferred from commercial due dates or course duration.
export const WEEKDAYS=Object.freeze([[1,'Thứ Hai'],[2,'Thứ Ba'],[3,'Thứ Tư'],[4,'Thứ Năm'],[5,'Thứ Sáu'],[6,'Thứ Bảy'],[0,'Chủ Nhật']].map(Object.freeze));
export const emptyCourseSchedule=()=>({startDate:'',endDate:'',weekdays:[]});
export function validCourseSchedule(value){
 if(value===undefined)return true; // Legacy records without schedule are valid.
 if(!value||typeof value!=='object'||!Array.isArray(value.weekdays))return false;
 const {startDate,endDate,weekdays}=value;
 if(typeof startDate!=='string'||typeof endDate!=='string'||(startDate&&!validDate(startDate))||(endDate&&!validDate(endDate))||(startDate&&endDate&&endDate<startDate))return false;
 return weekdays.every(n=>Number.isInteger(n)&&n>=0&&n<=6)&&new Set(weekdays).size===weekdays.length;
}
export function courseScheduleLines(value){
 if(!validCourseSchedule(value))throw Error('Invalid course schedule');
 const s=value??emptyCourseSchedule(),pending='Chưa xác nhận';
 return [['Bắt đầu',s.startDate?formatDue(s.startDate):pending],['Kết thúc',s.endDate?formatDue(s.endDate):pending],['Ngày học',WEEKDAYS.filter(([n])=>s.weekdays.includes(n)).map(([,label])=>label).join(' & ')||pending]];
}
