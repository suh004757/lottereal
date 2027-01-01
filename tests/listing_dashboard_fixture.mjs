const admin = {id:'00000000-0000-4000-8000-000000000001',app_metadata:{role:'admin'}};
const {rows = [],publications = []} = globalThis.sharedListingFixture ?? {};
const auth = {getUser:async()=>({data:{user:admin}}),getSession:async()=>({data:{session:{user:admin}}}),refreshSession:async()=>({data:{session:{user:admin}}})};
function query(data = [], table, filters = [], change) {
  const apply = () => {
    const matched = data.filter(row => filters.every(([key,value]) => row[key] === value));
    if (change) {
      if (globalThis.failListingUpdate) return {data:null,error:{message:'fixture update failed'}};
      for (const row of matched) Object.assign(row,change);
    }
    return {data:structuredClone(matched),count:matched.length};
  };
  return new Proxy({}, {get(_,key) {
    if (key === 'then') return resolve => resolve(apply());
    if (key === 'eq') return (key,value) => query(data,table,[...filters,[key,value]],change);
    if (key === 'single' || key === 'maybeSingle') return () => { const result = apply(); return {...result,data:result.data?.[0] ?? null}; };
    if (key === 'insert' && table === 'property_listings') return entries => {
      const added = entries.map(row => ({...row,admin_deleted_at:null,last_verified_at:new Date().toISOString()}));
      rows.push(...added); return query(added);
    };
    if (key === 'update' && table === 'property_listings') return patch => query(data,table,filters,Object.fromEntries(Object.entries(patch).filter(([,value])=>value!==undefined)));
    return () => query(data,table,filters,change);
  }});
}
const client = {auth,from(table) { return query(table === 'property_listings' ? rows : table === 'pf_public_listing_verifications_h1' ? publications : [],table); },rpc(name,args) {
  if (name === 'admin_list_property_listings') return query(rows);
  if (name === 'admin_list_listing_verifications') return query(publications.filter(row => row.listing_id === args.listing_id).reverse());
  if (name === 'admin_list_listing_requests') return query([{id:'00000000-0000-4000-8000-000000000002',status:'new',district:'잠실동',transaction_type:'전세',price_manwon:100000}]);
  if (name === 'admin_record_listing_verification') { publications.push({...structuredClone(args),verified_at:new Date().toISOString()}); return {data:true}; }
  if (name === 'pf_h1_fields_ready' || name === 'pf_admin_m1_ready') return {data:true};
  if (name === 'pf_admin_listing_notes') return notes.failRead ? {error:{message:'fixture read failed'}} : {data:structuredClone(notes.rows)};
  if (name === 'pf_admin_listing_note_add') {
    notes.attempts++;
    if (notes.failWrite) return {error:{message:'fixture write failed'}};
    const save = () => {
      notes.rows.unshift({id:crypto.randomUUID(),listing_id:args.p_listing,body:args.p_body,at:new Date().toISOString(),mine:true});
      return {data:true};
    };
    return notes.delay ? new Promise(resolve => setTimeout(() => resolve(save()),notes.delay)) : save();
  }
  return query();
}};
export const getSupabaseClient = () => client;
export const resetSupabaseClient = () => {};
export const getCurrentSessionUser = async () => admin;
export const refreshAdminSession = async () => ({user:admin});
export const signOutAdmin = async () => {};
const notes = {rows:[],attempts:0,delay:0,failRead:false,failWrite:false};
globalThis.listingFixture = {rows,publications,notes};
