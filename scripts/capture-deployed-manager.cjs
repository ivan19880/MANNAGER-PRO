const { chromium, devices } = require('playwright');
const fs = require('node:fs/promises'), path = require('node:path'), crypto = require('node:crypto');
const OUT=process.argv[2], SITE='https://ivanovich-subscription-manager-iphone.ivanovich-subscriptions-ivn19880.workers.dev', API='https://cqwlrlzhcphtygoctvvx.supabase.co';
const now=new Date(), day=(n)=>new Date(+now+n*864e5).toISOString().slice(0,10), at=(n)=>new Date(+now+n*864e5).toISOString();
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=uid(1), userId=uid(2), sessionId=uid(3);
const user={id:userId,aud:'authenticated',role:'authenticated',email:'administrateur@example.invalid',email_confirmed_at:at(-30),created_at:at(-30),updated_at:at(0),app_metadata:{provider:'email',providers:['email']},user_metadata:{},identities:[],factors:[]};
const encode=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const exp=Math.floor(Date.now()/1000)+7200;
const token=encode({alg:'HS256',typ:'JWT'})+'.'+encode({sub:userId,session_id:sessionId,aal:'aal2',aud:'authenticated',role:'authenticated',email:user.email,exp,iat:exp-7200,amr:[{method:'password',timestamp:exp-7200}]})+'.'+Buffer.from('LOCAL-FAKE-ONLY').toString('base64url');
const session={access_token:token,token_type:'bearer',refresh_token:'LOCAL-FICTIF-NON-UTILISABLE',expires_in:7200,expires_at:exp,user};
const base={organization_id:org,updated_at:at(-1),created_at:at(-10)};
const clients=[0,1,2,3].map(i=>({...base,id:uid(10+i),reference:'IVN-'+String(i+1).padStart(6,'0'),full_name:['Client Démo Alpha','Client Démo Bravo','Client Démo Charlie','Client Démo Delta'][i],first_name:['Alpha','Bravo','Charlie','Delta'][i],phone:null,phone_normalized:null,whatsapp:null,whatsapp_normalized:null,country:'CM',email:null,notes:'Données de démonstration',archived_at:i===3?at(-2):null,deleted_at:null,erased_at:null}));
const services=['Netflix','Spotify','Prime Video','YouTube Premium'].map((name,i)=>({...base,id:uid(20+i),name,slug:'demo-'+i,description:'Offre de démonstration',category:'Streaming',logo_path:null,available:true}));
const groups=services.map((s,i)=>({...base,id:uid(30+i),service_id:s.id,slug:'demo-group-'+i,name:i===0?'Netflix Partagé':s.name,license_type:'commercial',distribution_authorized:true,available:true}));
const plans=groups.map((g,i)=>({...base,id:uid(40+i),group_id:g.id,name:'1 mois',duration_quantity:1,duration_unit:'month',price_xaf:2000+i*500,available:true}));
const subs=clients.slice(0,3).map((c,i)=>({...base,id:uid(50+i),client_id:c.id,group_id:groups[i].id,reference:'SUB-'+String(i+1).padStart(6,'0'),archived_at:null,administrative_status:'open',notes:null}));
const periods=subs.map((s,i)=>({...base,id:uid(60+i),group_id:s.group_id,subscription_id:s.id,plan_id:plans[i].id,duration_quantity:1,duration_unit:'month',activation_date:day(-28),expiration_date:day([2,7,-1][i]),activation_at:at(-28),expires_at:at([2,7,-1][i]),normal_price_xaf:plans[i].price_xaf,discount_xaf:0,final_price_xaf:plans[i].price_xaf}));
const payments=subs.map((s,i)=>({...base,id:uid(70+i),subscription_id:s.id,period_id:periods[i].id,reference:'PAY-'+String(i+1).padStart(6,'0'),status:i===1?'pending':'paid',amount_xaf:plans[i].price_xaf,method:'orange_money',transaction_reference:null,occurred_at:at(-1),refunded_payment_id:null,actor_label:'Administrateur démo',notes:null,recorded_by:userId}));
const rules=[7,2,0].map((n,i)=>({...base,id:uid(80+i),days_before:n,local_time:'09:00:00',enabled:true}));
const notices=[0,2].map((i,j)=>({...base,id:uid(90+j),subscription_id:subs[i].id,expiration_date:periods[i].expiration_date,deadline_at:periods[i].expires_at,scheduled_at:at(-j/24),created_at:at(-j/24),days_before:j===0?2:0,kind:'reminder'}));
const db={memberships:[{organization_id:org,role:'super_admin',active:true}],settings:[{time_zone:'Africa/Douala',whatsapp_signature:'Manager Pro — Démonstration'}],organizations:[{id:org,name:'Streaming by Ivanovich'}],clients,services,service_groups:groups,service_plans:plans,promotions:[],service_reference_prices:[],subscriptions:subs,current_subscription_periods:periods,subscription_periods:periods,payments,renewals:[],expenses:[{...base,id:uid(100),reference:'EXP-000001',description:'Charge fictive',amount_xaf:500,occurred_at:at(-1),period_id:null}],notifications:notices,notification_receipts:[],reminders:[{...base,id:uid(101),subscription_id:subs[1].id,period_id:periods[1].id,rule_id:rules[0].id,expiration_date:periods[1].expiration_date,scheduled_at:at(1),published_at:null,cancelled_at:null}],reminder_rules:rules,reminder_overrides:[],message_templates:[],contact_logs:[]};
const manifest={site:SITE,production_commit:'6565c2e86662b4b66e5791c7dfad3a64e4354f19',captured_at:now.toISOString(),method:'Playwright sur URL Cloudflare en production. Connexion publique réelle. Toutes les requêtes Supabase des vues privées sont interceptées localement avec données fictives; aucune session ou donnée réelle; aucune écriture réseau autorisée.',screens:[],errors:[],assets:[]};
async function mock(context){
 await context.addInitScript(({site,session})=>{if(location.origin===site){localStorage.setItem('ivanovich-supabase-auth',JSON.stringify(session));Object.defineProperty(navigator,'standalone',{get:()=>true});}}, {site:SITE,session});
 await context.route('**/*',async r=>{
   const req=r.request(),u=new URL(req.url());
   if(u.origin===SITE && ['GET','HEAD'].includes(req.method()))return r.continue();
   if(u.origin!==API)return r.abort();
   const p=u.pathname, headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
   if(req.method()==='OPTIONS')return r.fulfill({status:204,headers,body:''});
   let body;
   if(p==='/auth/v1/user')body=user;
   else if(p.includes('/auth/v1/'))body=p.includes('passkey')?[]:p.includes('factor')?{all:[],totp:[],phone:[]}:session;
   else if(p.startsWith('/rest/v1/rpc/')){
     const name=p.split('/').pop(), args=req.postDataJSON()||{};
     if(name==='is_platform_owner')body=true;
     else if(name==='my_independent_admin_state')body=null;
     else if(name==='manage_push_device'&&args.action==='list')body=[{id:uid(120),label:'Appareil de démonstration',enabled:true,hide_details:true,disabled_days:[],other_days:true,current:false,last_status:'accepted',last_error:null,updated_at:at(0)}];
     else if(name==='platform_admin_list')body=[];
     else if(name==='search_audit_log')body=[];
     else body=[];
   }else if(p.startsWith('/rest/v1/')){
     body=db[p.split('/').pop()]||[];
     if((req.headers()['accept']||'').includes('application/vnd.pgrst.object+json'))body=body[0]||null;
   }else return r.abort();
   return r.fulfill({status:200,headers,body:JSON.stringify(body)});
 });
}
const routes=[['01-accueil','accueil'],['02-clients','clients'],['03-tous-clients','tous-clients'],['04-fiche-client','client-IVN-000001'],['05-nouveau-client','nouveau-client'],['06-modifier-client','modifier-client-IVN-000001'],['07-abonnements','abonnements'],['08-tous-abonnements','tous-abonnements'],['09-fiche-abonnement','abonnement-SUB-000001'],['10-nouvel-abonnement','nouvel-abonnement'],['11-echeances-proches','echeances-proches'],['12-abonnements-expires','abonnements-expires'],['13-paiements','paiements'],['14-nouveau-paiement','nouveau-paiement'],['15-fiche-paiement','paiement-PAY-000001'],['16-compte','compte'],['17-catalogue','catalogue'],['18-promotions','promotions'],['19-depenses','depenses'],['20-calendrier','calendrier'],['21-statistiques','statistiques'],['22-notifications','notifications'],['23-regles-rappels','regles-rappels'],['24-notifications-push','appareils-push'],['25-whatsapp','whatsapp-abonnement-SUB-000001-reminder'],['26-modeles-whatsapp','modeles-whatsapp'],['27-reglages','reglages'],['28-securite-compte','configuration'],['29-administrateurs','administrateurs'],['30-journal','journal'],['31-sauvegardes','sauvegardes'],['32-corbeille','corbeille'],['33-renouvellements','renouvellements'],['34-archives-clients','clients-archives'],['35-autorisations','autorisations'],['36-clients-a-relancer','clients-a-relancer'],['37-clients-contactes','clients-contactes'],['38-historique-renouvellements','historique-renouvellements']];
async function take(page,name,route,mode){
 const title=await page.locator('h1').first().textContent({timeout:4500}).catch(()=>null);
 const visible=await page.locator('body').innerText().catch(()=> '');
 if(!title||/accès indisponible|vérification des droits|vérification de la session|connexion requise/i.test(title)||/Chargement des données métier…/.test(visible))throw new Error('Vue non validée: '+String(title));
 if(mode==='fixture'&&/connexion|se connecter/i.test(title)&&route!=='configuration')throw new Error('Session fictive non reconnue: '+title);
 const file=name+'.png';await page.screenshot({path:path.join(OUT,file),animations:'disabled'});
 manifest.screens.push({file,route,title,mode,viewport:page.viewportSize()});
}
(async()=>{
 await fs.mkdir(OUT,{recursive:true});
 const browser=await chromium.launch({headless:true});
 try{
  const pub=await browser.newContext({...devices['iPhone 13'],serviceWorkers:'block',locale:'fr-FR',timezoneId:'Africa/Douala',deviceScaleFactor:2});
  await pub.route('**/*',r=>new URL(r.request().url()).origin===SITE&&r.request().method()==='GET'?r.continue():r.abort());
  const p=await pub.newPage();
  const res=await p.goto(SITE,{waitUntil:'domcontentloaded',timeout:30000});
  if(!res||!res.ok())throw new Error('Site HTTP '+res?.status());
  manifest.http_status=res.status();
  await p.locator('h1').first().waitFor({timeout:15000});
  await p.waitForTimeout(1000);
  await p.screenshot({path:path.join(OUT,'00-connexion-publique.png'),animations:'disabled'});
  manifest.screens.push({file:'00-connexion-publique.png',route:'/',title:await p.locator('h1').first().textContent(),mode:'public-live',viewport:p.viewportSize()});
  for(const src of await p.locator('script[src]').evaluateAll(es=>es.map(e=>e.src))){
    if(new URL(src).origin===SITE){const b=await pub.request.get(src);if(b.ok())manifest.assets.push({url:src,sha256:crypto.createHash('sha256').update(await b.body()).digest('hex')});}
  }
  await pub.close();
  const ctx=await browser.newContext({...devices['iPhone 13'],serviceWorkers:'block',locale:'fr-FR',timezoneId:'Africa/Douala',deviceScaleFactor:2});
  await mock(ctx);const page=await ctx.newPage();
  await page.goto(SITE+'/#accueil',{waitUntil:'domcontentloaded',timeout:30000});
  await page.getByRole('heading',{name:'Tableau de bord',exact:true}).waitFor({timeout:18000});
  await page.waitForTimeout(1200);
  for(const [name,route] of routes){
   try{
    await page.evaluate(route=>{location.hash=route},route);
    await page.waitForTimeout(600);
    await page.locator('h1').first().waitFor({timeout:4500});
    if(route==='appareils-push'){await page.locator('details').last().evaluate(e=>e.open=true).catch(()=>{});await page.waitForTimeout(300);}
    await take(page,name,route,'fixture');
   }catch(e){manifest.errors.push({route,error:String(e)});}
  }
  await ctx.close();
  const desktop=await browser.newContext({viewport:{width:1440,height:960},deviceScaleFactor:1,locale:'fr-FR',timezoneId:'Africa/Douala',serviceWorkers:'block'});
  await mock(desktop);
  const d=await desktop.newPage();
  await d.goto(SITE+'/#accueil',{waitUntil:'domcontentloaded',timeout:30000});
  await d.getByRole('heading',{name:'Tableau de bord',exact:true}).waitFor({timeout:15000});await d.waitForTimeout(800);
  for(const [name,route] of [['39-desktop-accueil','accueil'],['40-desktop-clients','tous-clients'],['41-desktop-abonnements','tous-abonnements'],['42-desktop-compte','compte']]){
   try{await d.evaluate(route=>location.hash=route,route);await d.waitForTimeout(600);await take(d,name,route,'fixture');}catch(e){manifest.errors.push({route,error:String(e)})}
  }
  await desktop.close();
 }catch(e){manifest.errors.push({fatal:String(e)});process.exitCode=1;}finally{await browser.close();await fs.writeFile(path.join(OUT,'manifest.json'),JSON.stringify(manifest,null,2));}
 console.log('Captures '+manifest.screens.length+' ; erreurs '+manifest.errors.length);
})();
