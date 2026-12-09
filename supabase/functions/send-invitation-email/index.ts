import {createClient} from "npm:@supabase/supabase-js@2.106.2";
import {createInvitationEmailHandler} from './handler.mjs';

Deno.serve(createInvitationEmailHandler({createClient}));
