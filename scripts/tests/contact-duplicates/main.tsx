import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ContactForm} from '../../../src/features/people/ContactForm';
import {ContactPicker} from '../../../src/components/ui';
import {ContactEditForm} from '../../../src/features/people/ContactEditForm';
import '../../../src/styles.css';
const params=new URLSearchParams(location.search),locale=params.get('locale')==='fr'?'fr':'en',scenario=params.get('scenario')??'form';
const organization={id:'org',name:'Duplicate review pilot',currency:'CAD'};
const initial=[1,2,3].map(i=>({id:'contact'+i,first_name:'Yannick',last_name:'Goulet',middle_name:i===3?'Pierre':null,type:i===1?'owner':'rider',email:null,phone:null,date_of_birth:i===2?'1980-01-01':null}));
window.creations=[];window.dismissals=[];window.reuses=[];
initial.push({id:'unrelated',first_name:'Other',last_name:'Person',middle_name:null,type:'rider',email:null,phone:null,date_of_birth:'1990-01-01'});
function Fixture(){const [contacts,setContacts]=useState(initial),[value,setValue]=useState('');return <main style={{maxWidth:900,margin:'0 auto',padding:12}}>{scenario==='edit'?<ContactEditForm contact={{...initial[0],middle_name:'Pierre'}} locale={locale} onCancel={()=>{}} onUpdateContact={async(id,input)=>{window.creations.push({id,...input});}}/>:scenario==='picker'?<ContactPicker contacts={contacts} contactRoles={["owner","payer","booker","agent"].map(role=>({contact_id:"contact1",role,organization_id:"org"}))} organization={organization} role="rider" label="Rider" locale={locale} value={value} onChange={value=>{window.reuses.push(value);setValue(value);}} onCreateContact={async input=>{window.creations.push(input);const contact={...input,id:'new'+window.creations.length};setContacts(current=>[...current,contact]);return contact;}}/>:<ContactForm contacts={contacts} organization={organization} locale={locale} onSearchIdentityCandidates={scenario==='dismissed'?async()=>[]:undefined} onDismissIdentityCandidate={async candidate=>{window.dismissals.push(candidate);}} onCreateContact={async input=>{window.creations.push(input);setContacts(current=>[...current,{...input,id:'new'+window.creations.length}]);}} onCreated={()=>{window.reuses.push('form-completed');}}/>}</main>;}
const officialPartner = {
  issuer_type: 'provincial_territorial_sport_organization',
  country_code: 'CA',
  is_active: true,
  metadata: {equestrian_canada_partner: true},
};
const membershipIssuers = [
  {...officialPartner, id: 'cq', code: 'CHEVAL_QUEBEC', name: 'Cheval Québec'},
  {id: 'nrha', code: 'NRHA', name: 'National Reining Horse Association', is_active: true},
  {...officialPartner, id: 'nl', code: 'NLEA', name: 'Newfoundland and Labrador Equestrian Association'},
];
const membershipRequirements = ['cq', 'nl'].map((issuerId) => ({
  contact_type: 'rider', external_credential_issuer_id: issuerId,
  identifier_type: 'membership', requirement_group_code: 'opts', match_rule: 'at_least_one', is_required: true,
}));

function MembershipFixture() {
  return <main style={{maxWidth:900,margin:'0 auto',padding:12}}>
    {scenario === 'memberships-edit' ? (
      <ContactEditForm
        contact={{...initial[0],type:'rider'}}
        contactExternalIdentifiers={[{contact_id: initial[0].id, external_credential_issuer_id: 'cq', identifier_value: 'CQ-123'}]}
        externalCredentialIssuers={membershipIssuers}
        membershipRequirements={membershipRequirements}
        locale={locale}
        onCancel={() => {}}
        onUpdateContact={async (_id, input) => { window.creations.push(input); }}
      />
    ) : (
      <ContactForm organization={organization} locale={locale} externalCredentialIssuers={membershipIssuers}
        defaultType="rider" membershipRequirements={membershipRequirements}
        onCreateContact={async (input) => { window.creations.push(input); }} />
    )}
  </main>;
}

createRoot(document.getElementById('root')!).render(scenario.startsWith('memberships-') ? <MembershipFixture/> : <Fixture/>);
