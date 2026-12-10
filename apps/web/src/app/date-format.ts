// Display dates in Peru as DD-MM-AAAA; transmit ISO date-only strings to API.
export function displayDate(value:string|null|undefined):string {
 if(!value)return '—';
 const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
 return m?m[3]+'-'+m[2]+'-'+m[1]:value;
}
export function parseDate(value:string):string|null {
 const m=/^(\d{2})-(\d{2})-(\d{4})$/.exec(value.trim());if(!m)return null;
 const iso=m[3]+'-'+m[2]+'-'+m[1],d=new Date(iso+'T00:00:00Z');
 return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===iso?iso:null;
}
export function monthLabel(value:string):string {
 const m=/^(\d{4})-(\d{2})$/.exec(value);
 return m?(['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'][Number(m[2])-1]??m[2])+' '+m[1]:value;
}