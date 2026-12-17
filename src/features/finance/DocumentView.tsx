import {PdfDownload} from './PdfDownload';
import {InvoiceEmail} from './InvoiceEmail';
import {invoiceBody} from '../../../server/billing/invoice-html.mjs';
import documentStyles from './billingDocument.css?inline';
import type {Json} from '../../services/billingFolio';

export function DocumentView({document,locale,personal=true,invoicePreview=false,showPdfControls=true}:{document:Json;locale:string;personal?:boolean;invoicePreview?:boolean;showPdfControls?:boolean}){
 return <>
  <style>{documentStyles}</style>
  <article className="billing-document" dangerouslySetInnerHTML={{__html:invoiceBody(document,locale,{invoicePreview})}}/>
  {!invoicePreview&&showPdfControls&&<>
   <PdfDownload document={document} personal={personal} locale={locale}/>
   {!personal&&<InvoiceEmail document={document} locale={locale}/>}
  </>}
 </>;
}
