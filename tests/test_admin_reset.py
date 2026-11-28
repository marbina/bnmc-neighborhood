from pathlib import Path
import base64
import importlib.util
import json
import unittest
from urllib.error import HTTPError

spec=importlib.util.spec_from_file_location('reset',str(Path(__file__).resolve().parents[1]/'admin-reset-password.py'))
reset=importlib.util.module_from_spec(spec);spec.loader.exec_module(reset)
ID='00000000-0000-0000-0000-000000000001'
class Response:
    def __init__(self,value):self.value=value
    def __enter__(self):return self
    def __exit__(self,*args):pass
    def read(self):return json.dumps(self.value).encode()
class Opener:
    def __init__(self,values):self.values=list(values);self.requests=[]
    def open(self,req,timeout):
        self.requests.append(req)
        value=self.values.pop(0)
        if isinstance(value,Exception):raise value
        return Response(value)

class ResetTests(unittest.TestCase):
    def test_project_and_admin_keys(self):
        for url in ['http://example.supabase.co','https://example.com','https://secret@x.supabase.co','https://x.supabase.co/path']:
            with self.assertRaises(reset.ResetError):reset.project_url(url)
        for key in ['sb_publishable_not_admin','sbp_personal_token','unsafe\nkey']:
            with self.assertRaises(reset.ResetError):reset.admin_headers(key)
        secret='sb_secret_'+('x'*25);headers=reset.admin_headers(secret)
        self.assertNotIn('Authorization',headers)
        claims=base64.urlsafe_b64encode(b'{"role":"service_role"}').decode().rstrip('=')
        jwt='header.'+claims+'.signature';self.assertEqual(reset.admin_headers(jwt)['Authorization'],'Bearer '+jwt)
    def test_target_check_and_password_only_update(self):
        opener=Opener([{'id':ID,'email':'staff@example.org'},[{'display_name':'Staff','is_active':True,'categories':[]}],{'id':ID}])
        api=reset.AdminAPI(reset.DEFAULT_PROJECT,'sb_secret_'+('x'*25),opener)
        user,staff=reset.get_staff(api,ID);reset.set_password(api,user['id'],'new-strong-password')
        self.assertEqual(opener.requests[-1].method,'PUT')
        self.assertEqual(json.loads(opener.requests[-1].data),{'password':'new-strong-password'})
        self.assertNotIn('new-strong-password',opener.requests[-1].full_url)
        self.assertEqual(len(opener.requests),3)
    def test_inactive_staff_and_mismatched_id_are_blocked(self):
        for values in [[{'id':ID,'email':'staff@example.org'},[]],[{'id':ID,'email':'staff@example.org'},[{'is_active':False}]],[{'id':'other','email':'staff@example.org'}]]:
            opener=Opener(values);api=reset.AdminAPI(reset.DEFAULT_PROJECT,'sb_secret_'+('x'*25),opener)
            with self.assertRaises(reset.ResetError):reset.get_staff(api,ID)
            self.assertTrue(all(req.method=='GET' for req in opener.requests))
    def test_no_secret_in_errors_and_no_redirect_following(self):
        opener=Opener([HTTPError('https://example.supabase.co',400,'secret-password',{},None)])
        api=reset.AdminAPI(reset.DEFAULT_PROJECT,'sb_secret_'+('x'*25),opener)
        with self.assertRaises(reset.ResetError) as ctx:reset.set_password(api,ID,'secret-password')
        self.assertNotIn('secret-password',str(ctx.exception))
        self.assertIsNone(reset.NoRedirects().redirect_request(None,None,302,'',{},'https://other.example'))
    def test_verify_does_not_reset_and_never_sends_admin_key_to_website(self):
        import contextlib,io
        direct=Opener([{'access_token':'private-direct-session','user':{'id':ID}}])
        website=Opener([{'access_token':'private-website-session'}])
        api=reset.AdminAPI(reset.DEFAULT_PROJECT,'sb_secret_'+('x'*25),direct)
        out=io.StringIO()
        with contextlib.redirect_stdout(out):
            reset.verify_login(api,{'id':ID,'email':'staff@example.org'},'private-password',website)
        self.assertEqual(direct.requests[0].method,'POST')
        self.assertIn('/auth/v1/token?',direct.requests[0].full_url)
        self.assertTrue(all(r.method!='PUT' for r in direct.requests+website.requests))
        self.assertFalse(any(k.lower() in ('apikey','authorization') for k in website.requests[0].headers))
        for secret in ['private-password','private-direct-session','private-website-session','sb_secret_']:
            self.assertNotIn(secret,out.getvalue())
    def test_verify_wrong_account_stops_before_website(self):
        direct=Opener([{'access_token':'session','user':{'id':'other'}}]);website=Opener([])
        api=reset.AdminAPI(reset.DEFAULT_PROJECT,'sb_secret_'+('x'*25),direct)
        with self.assertRaises(reset.ResetError):reset.verify_login(api,{'id':ID,'email':'staff@example.org'},'password',website)
        self.assertEqual(website.requests,[])
    def test_reset_verifies_the_identical_password_without_reentry(self):
        import contextlib,io
        password='a-private-new-password'
        direct=Opener([{'id':ID},{'access_token':'session','user':{'id':ID}}])
        website=Opener([{'access_token':'website-session'}])
        api=reset.AdminAPI(reset.DEFAULT_PROJECT,'sb_secret_'+('x'*25),direct)
        out=io.StringIO()
        with contextlib.redirect_stdout(out):
            reset.reset_and_verify(api,{'id':ID,'email':'staff@example.org'},password,website)
        self.assertEqual([r.method for r in direct.requests],['PUT','POST'])
        for r in direct.requests+website.requests:
            self.assertEqual(json.loads(r.data)['password'],password)
        self.assertNotIn(password,out.getvalue())
        self.assertIn('both sign-in checks succeeded',out.getvalue())
if __name__=='__main__':unittest.main()
