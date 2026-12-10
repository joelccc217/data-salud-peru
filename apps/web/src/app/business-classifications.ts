import {Component,OnInit,inject} from '@angular/core';
import {HttpClient,HttpParams} from '@angular/common/http';
import {FormsModule} from '@angular/forms';
import {DecimalPipe,DatePipe} from '@angular/common';
import {firstValueFrom} from 'rxjs';
import {DragDropModule,CdkDragDrop} from '@angular/cdk/drag-drop';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatIconModule} from '@angular/material/icon';
type Group={id:string;name:string;included:boolean};
type Row={label:string;total:string;group:string;reviewed:boolean};
type Cut={id:string;region:string;province:string;district:string;year:number;created_at:string};
@Component({selector:'app-business-classifications',standalone:true,imports:[FormsModule,DecimalPipe,DatePipe,DragDropModule,MatButtonModule,MatCardModule,MatCheckboxModule,MatFormFieldModule,MatInputModule,MatSelectModule,MatProgressBarModule,MatIconModule],templateUrl:'./business-classifications.html',styleUrl:'./business-classifications.css'})
export class BusinessClassifications implements OnInit{
 rejectEntry=()=>false;
 private http=inject(HttpClient);groups:Group[]=[];rows:Row[]=[];cuts:Cut[]=[];cut='';revision=0;
 baseline='';changes=new Set<string>();marked=new Set<string>();search='';newName='';target='';source='Por clasificar';busy=false;error='';message='';preview=false;ready=false;
 get dirty(){return this.changes.size>0||JSON.stringify(this.groups)!==this.baseline;}
 get total(){return this.rows.reduce((a,b)=>a+Number(b.total),0);}
 get pending(){return this.amount('Por clasificar');}
 get included(){return this.rows.filter(r=>this.groups.find(g=>g.id===r.group)?.included).reduce((a,b)=>a+Number(b.total),0);}
 get visible(){return this.rows.filter(r=>(!this.source||r.group===this.source)&&r.label.toLowerCase().includes(this.search.trim().toLowerCase())).sort((a,b)=>Number(b.total)-Number(a.total)||a.label.localeCompare(b.label,'es'));}
 get orderedGroups(){return [...this.groups].sort((a,b)=>a.id==='Por clasificar'?-1:b.id==='Por clasificar'?1:a.name.localeCompare(b.name,'es'));}
 groupRows(id:string){return this.rows.filter(r=>r.group===id).sort((a,b)=>Number(b.total)-Number(a.total));}
 amount(id:string){return this.rows.filter(r=>r.group===id).reduce((a,b)=>a+Number(b.total),0);}
 name(id:string){return this.groups.find(g=>g.id===id)?.name??'Por clasificar';}
 async ngOnInit(){try{this.cuts=await firstValueFrom(this.http.get<Cut[]>('/api/acreditaciones/imports'));this.cut=this.cuts[0]?.id??'';await this.load();}catch{this.error='No se pudo consultar los cortes.';}}
 async load(){this.busy=true;this.ready=false;this.error='';this.preview=false;
 try{const d=await firstValueFrom(this.http.get<{groups:Group[];rows:Row[];revision:number}>('/api/commercial-groups',{params:new HttpParams().set('cut',this.cut)}));this.groups=d.groups;this.rows=d.rows;this.revision=d.revision;this.baseline=JSON.stringify(this.groups);this.changes.clear();this.marked.clear();this.ready=true;}
 catch(e:any){this.error=e.error?.message??'No se pudo cargar el catálogo.';}finally{this.busy=false;}}
 create(){const name=this.newName.trim();if(!name||this.groups.some(g=>g.name.toLowerCase()===name.toLowerCase())){this.error='Escribe un nombre único.';return;}this.groups=[...this.groups,{id:crypto.randomUUID(),name,included:true}];this.newName='';this.error='';this.preview=false;}
 edit(){this.preview=false;}
 remove(g:Group){if(g.id==='Por clasificar')return;this.move(this.groupRows(g.id).map(r=>r.label),'Por clasificar');this.groups=this.groups.filter(x=>x.id!==g.id);if(this.target===g.id)this.target='';if(this.source===g.id)this.source='Por clasificar';this.preview=false;}
 mark(label:string,on:boolean){if(on)this.marked.add(label);else this.marked.delete(label);}
 markVisible(){for(const r of this.visible)this.marked.add(r.label);}
 move(labels:string[],group:string){if(!this.groups.some(g=>g.id===group))return;const set=new Set(labels);for(const r of this.rows){if(set.has(r.label)){r.group=group;r.reviewed=true;this.changes.add(r.label);this.marked.delete(r.label);}}this.preview=false;}
 moveMarked(){this.move([...this.marked],this.target);}
 drop(e:CdkDragDrop<string>,group:string){const label=e.item.data as string;if(label)this.move(this.marked.has(label)?[...this.marked]:[label],group);}
 async save(){if(!this.preview||this.busy)return;this.busy=true;this.error='';this.message='';
 try{await firstValueFrom(this.http.post('/api/commercial-groups',{revision:this.revision,groups:this.groups.map(g=>({...g,name:g.name.trim()})),changes:this.rows.filter(r=>this.changes.has(r.label)).map(r=>({label:r.label,unit:r.group}))}));this.message='Grupos guardados y auditados. Los análisis usarán esta clasificación.';await this.load();}
 catch(e:any){this.error=e.error?.message??'No se pudo guardar.';}finally{this.busy=false;}}
}
