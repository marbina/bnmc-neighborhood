#!/usr/bin/env python3
"""One-time, interactive Supabase staff password reset. Never stores credentials.

Run locally with Python 3. Uses only the standard library. No application changes.
"""
import base64
import getpass
import json
import re
import sys
import uuid
import warnings
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

DEFAULT_PROJECT = 'https://vwfngwhgpjvwndufyzfz.supabase.co'
WEBSITE = 'https://159-203-143-149.sslip.io'


class ResetError(Exception):
    pass


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def project_url(value):
    u = urlsplit(value.strip())
    if (u.scheme != 'https' or u.username or u.password or u.port
            or not re.fullmatch(r'[a-z0-9-]+\.supabase\.co', u.hostname or '')
            or u.path not in ('', '/') or u.query or u.fragment):
        raise ResetError('Use your HTTPS Supabase project URL ending in .supabase.co.')
    return 'https://' + u.hostname


def admin_headers(key):
    if not key or any(c.isspace() for c in key):
        raise ResetError('Paste the project secret or legacy service_role key without spaces.')
    headers = {'apikey': key, 'Content-Type': 'application/json',
               'Accept': 'application/json', 'User-Agent': 'BNMC-local-staff-reset/1.0'}
    if key.startswith('sb_secret_') and len(key) >= 20:
        # New secret keys belong in apikey, not an Authorization JWT header.
        return headers
    try:
        encoded = key.split('.')[1]
        claims = json.loads(base64.urlsafe_b64decode(encoded + '=' * (-len(encoded) % 4)))
    except Exception:
        raise ResetError('Use a project secret (sb_secret_...) or legacy service_role key, not a publishable key or personal access token.') from None
    if not isinstance(claims, dict) or claims.get('role') != 'service_role':
        raise ResetError('This key is not an administrative service_role key.')
    headers['Authorization'] = 'Bearer ' + key
    return headers


class AdminAPI:
    def __init__(self, project, key, opener=None):
        self.project = project_url(project)
        self.headers = admin_headers(key)
        self.opener = opener or build_opener(NoRedirects())

    def call(self, path, method='GET', payload=None):
        req = Request(self.project + path,
                      data=None if payload is None else json.dumps(payload).encode('utf-8'),
                      headers=self.headers, method=method)
        try:
            with self.opener.open(req, timeout=25) as response:
                return json.loads(response.read())
        except HTTPError as exc:
            if exc.code in (401, 403):
                message = 'Administrative access was rejected. Check the project URL, key and account permissions.'
            elif exc.code == 404:
                message = 'The account or endpoint was not found. Check the project and staff user ID.'
            elif exc.code == 400 and path.startswith('/auth/v1/token'):
                try:
                    code = json.loads(exc.read()).get('error_code')
                except Exception:
                    code = None
                message = {
                    'invalid_credentials': 'Supabase rejected this email/password pair (invalid_credentials). Check the exact account email and the newly chosen password.',
                    'email_not_confirmed': 'The password sign-in is blocked because the account email is unconfirmed. A password reset does not confirm email.',
                    'user_banned': 'The account is banned. A password reset does not remove a ban.'
                }.get(code, 'Supabase rejected password sign-in. Check the account status in Authentication > Users.')
            elif exc.code in (400, 422):
                message = 'Supabase rejected the request. For a password update, use a different strong password that meets your project policy.'
            elif exc.code == 429:
                message = 'Supabase is rate-limiting requests. Wait before trying again.'
            else:
                message = 'Supabase returned HTTP ' + str(exc.code) + '. No automatic retry was made.'
            # Never print the provider response, request headers or body.
            raise ResetError(message) from None
        except (URLError, TimeoutError, OSError, ValueError):
            raise ResetError('Could not confirm the Supabase response. Check your connection. If this happened during the reset, try signing in before repeating it.') from None


def get_staff(api, user_id):
    try:
        user_id = str(uuid.UUID(user_id.strip()))
    except ValueError:
        raise ResetError('Copy the staff user_id UUID from the Supabase SQL result.') from None
    raw = api.call('/auth/v1/admin/users/' + user_id)
    user = raw.get('user', raw) if isinstance(raw, dict) else {}
    if user.get('id') != user_id or not isinstance(user.get('email'), str) or not user['email']:
        raise ResetError('The account response did not match the requested user. Stopped.')
    query = urlencode({'user_id': 'eq.' + user_id,
                       'select': 'display_name,is_active,categories', 'limit': '1'})
    staff = api.call('/rest/v1/approvers?' + query)
    if not isinstance(staff, list) or len(staff) != 1 or staff[0].get('is_active') is not True:
        raise ResetError('This account is not an active BNMC approver. No password was changed.')
    return user, staff[0]


def set_password(api, user_id, password):
    if not 12 <= len(password) <= 200:
        raise ResetError('Choose a password of 12–200 characters.')
    result = api.call('/auth/v1/admin/users/' + user_id, method='PUT',
                      payload={'password': password})
    user = result.get('user', result) if isinstance(result, dict) else {}
    if user.get('id') != user_id:
        raise ResetError('The update response could not be verified. Try signing in before repeating the reset.')


def display(value):
    return ''.join(c for c in str(value) if c.isprintable())


def verify_login(api, user, password, opener=None):
    # The admin key goes only to the Supabase project; never to the website.
    direct = api.call('/auth/v1/token?grant_type=password', method='POST',
                      payload={'email': user['email'], 'password': password})
    if (not isinstance(direct, dict) or not direct.get('access_token')
            or direct.get('user', {}).get('id') != user['id']):
        raise ResetError('Supabase sign-in did not return the selected account. Stopped.')
    print('Supabase password sign-in: passed for the selected staff account.')
    # Do not print or persist either sign-in session.
    del direct
    req = Request(WEBSITE + '/api/auth/password', method='POST',
                  headers={'Content-Type': 'application/json', 'Accept': 'application/json'},
                  data=json.dumps({'email': user['email'], 'password': password}).encode('utf-8'))
    try:
        with (opener or build_opener(NoRedirects())).open(req, timeout=25) as response:
            result = json.loads(response.read())
    except HTTPError as exc:
        if exc.code == 429:
            raise ResetError('Supabase sign-in passed, but the website rate limit is active. Wait 10 minutes before retrying the website.') from None
        raise ResetError('Supabase sign-in passed, but the website returned HTTP ' + str(exc.code) + '. Report this result without sharing your password or key.') from None
    except (URLError, TimeoutError, OSError, ValueError):
        raise ResetError('Supabase sign-in passed, but the website check could not finish. Check the website connection.') from None
    if not isinstance(result, dict) or not result.get('access_token'):
        raise ResetError('The website did not return a successful sign-in session.')
    print('BNMC website password sign-in: passed.')


def reset_and_verify(api, user, password, opener=None):
    set_password(api, user['id'], password)
    print('Password update accepted. Checking sign-in with that exact password…')
    verify_login(api, user, password, opener)
    print('Password reset and both sign-in checks succeeded.')


def main():
    if not sys.stdin.isatty():
        raise ResetError('Run this file directly in Terminal. Do not pipe secrets into it.')
    warnings.simplefilter('error', getpass.GetPassWarning)
    print('BNMC staff password reset — credentials stay in this process only.')
    print('No email is required. Existing account identity and approver permissions are preserved.')
    project = project_url(input('Project URL [Enter for the configured BNMC project]: ').strip() or DEFAULT_PROJECT)
    user_id = input('Staff user_id UUID from Supabase SQL: ').strip()
    key = getpass.getpass('Supabase secret / legacy service_role key (hidden): ').strip()
    api = AdminAPI(project, key)
    user, staff = get_staff(api, user_id)
    verify_only = '--verify' in sys.argv[1:]
    print('\nProject: ' + project)
    print('Account: ' + display(user['email']))
    print('Staff name: ' + display(staff.get('display_name', '')))
    print('User ID: ' + user['id'])
    print('General approver: ' + ('yes' if staff.get('categories') == [] else 'no; assigned categories only'))
    if not user.get('email_confirmed_at'):
        print('Email is unconfirmed. This tool does not change confirmation status; that may still prevent sign-in.')
    if verify_only:
        password = getpass.getpass('Current password you set during the reset (hidden): ')
        verify_login(api, user, password)
        print('Use the exact account email shown above and this password on ' + WEBSITE + '/ .')
        print('If the browser still fails, clear its saved email/password or use a private window.')
        return
    password = getpass.getpass('New password, 12–200 characters (hidden): ')
    repeated = getpass.getpass('Repeat new password (hidden): ')
    if password != repeated:
        raise ResetError('Passwords did not match. No password was changed.')
    if not 12 <= len(password) <= 200:
        raise ResetError('Choose a password of 12–200 characters. No password was changed.')
    confirmed = input('To reset this account, type its email exactly: ').strip()
    if confirmed != user['email']:
        raise ResetError('Account confirmation did not match. No password was changed.')
    reset_and_verify(api, user, password)
    print('Sign in with ' + display(user['email']) + ' and the password you just chose.')
    print('No administrative key was saved and no application redeployment is needed.')


if __name__ == '__main__':
    try:
        main()
    except (ResetError, getpass.GetPassWarning) as exc:
        print('\n' + str(exc), file=sys.stderr)
        sys.exit(1)
    except (KeyboardInterrupt, EOFError):
        print('\nStopped. No further requests were made.', file=sys.stderr)
        sys.exit(1)
