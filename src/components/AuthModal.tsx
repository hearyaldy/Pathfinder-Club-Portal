import React, { useState } from 'react';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { doc, runTransaction } from 'firebase/firestore';
import { X, ShieldCheck, LogOut } from 'lucide-react';
import { useClub } from '../context/ClubContext';
import { auth, db } from '../firebase';
import { AuthUser } from '../types/club';

function friendlyAuthError(err: unknown): string {
  switch ((err as { code?: string })?.code) {
    case 'auth/email-already-in-use': return 'This email already has an account. Please sign in.';
    case 'auth/invalid-email': return 'Enter a valid email address.';
    case 'auth/weak-password': return 'Use a password with at least 6 characters.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found': return 'Incorrect email or password.';
    case 'auth/popup-blocked': return 'Allow popups for this site, then try Google sign-in again.';
    case 'auth/popup-closed-by-user': return 'Google sign-in was cancelled. Try again when ready.';
    case 'auth/unauthorized-domain': return 'This domain must be added to Firebase Authentication’s authorized domains.';
    case 'auth/operation-not-allowed': return 'This sign-in provider needs to be enabled in Firebase Authentication.';
    case 'auth/account-exists-with-different-credential': return 'Sign in using your existing email and password for this account.';
    case 'permission-denied': return 'The request could not be saved. Check that the latest Firestore rules are deployed.';
    default: return 'Something went wrong. Check your connection and try again.';
  }
}

export const AuthModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  const { signedInUser, sessionProfile, profileLoading, profileError, allClubs, organizations } = useClub();
  const [tab, setTab] = useState<'signin' | 'register'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [clubId, setClubId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputClass = 'mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-900';
  const availableClubs = allClubs.filter(club => organizations.some(org => org.id === club.orgId));
  const clubSelect = <label className="block text-xs font-semibold text-slate-700">Which club do you belong to? *
    <select required value={clubId} onChange={event => setClubId(event.target.value)} className={inputClass}>
      <option value="">Choose your club</option>
      {availableClubs.map(club => <option key={club.id} value={club.id}>{club.name} · {organizations.find(org => org.id === club.orgId)?.churchName}</option>)}
    </select>
    {!availableClubs.length && <span className="mt-2 block text-amber-800">No clubs are available yet. Ask an administrator to add your club.</span>}
  </label>;

  async function submitRequest(displayName: string) {
    const user = auth.currentUser;
    const club = availableClubs.find(item => item.id === clubId);
    if (!user || !club || !displayName.trim()) throw new Error('Choose a club and enter your name.');
    // Never overwrite an existing approval or assignment when someone signs in again.
    await runTransaction(db, async transaction => {
      const ref = doc(db, 'users', user.uid);
      if ((await transaction.get(ref)).exists()) return;
      const profile: Omit<AuthUser, 'id'> = {
        name: displayName.trim(), email: user.email ?? '', role: 'Parent / Member',
        orgId: club.orgId, clubId: club.id, accountStatus: 'Pending',
      };
      transaction.set(ref, profile);
    });
  }

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await action(); } catch (err) { setError(friendlyAuthError(err)); }
    finally { setBusy(false); }
  }

  if (!isOpen) return null;
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs">
    <div role="dialog" aria-modal="true" aria-labelledby="auth-title" className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
      <div className="flex items-center justify-between bg-blue-950 px-6 py-4 text-white">
        <h2 id="auth-title" className="flex items-center gap-2 font-bold"><ShieldCheck className="h-5 w-5 text-amber-400" />Club account</h2>
        <button onClick={onClose} aria-label="Close sign-in" className="rounded-lg p-2 hover:bg-blue-900"><X className="h-5 w-5" /></button>
      </div>
      <div className="space-y-4 overflow-y-auto p-6">
        {(error || profileError) && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error || profileError}</p>}
        {profileLoading ? <p role="status">Loading your account…</p> : signedInUser ? <>
          <p className="text-sm text-slate-600">Signed in as <strong>{signedInUser.email}</strong></p>
          {sessionProfile ? <div role="status" className="space-y-2 rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm">
            <h3 className="font-bold">{sessionProfile.accountStatus === 'Pending' ? 'Waiting for admin approval' : sessionProfile.accountStatus === 'Rejected' ? 'Access request declined' : 'Account approved'}</h3>
            <p>{sessionProfile.accountStatus === 'Pending' ? 'A Super Admin will review your club and assign your role. Leadership access will appear automatically after approval.' : sessionProfile.accountStatus === 'Rejected' ? 'Contact a Super Admin if your club or access needs to be reviewed again.' : `Your assigned role: ${sessionProfile.role}`}</p>
            <p className="text-xs">Club: {allClubs.find(club => club.id === sessionProfile.clubId)?.name ?? organizations.find(org => org.id === sessionProfile.orgId)?.churchName ?? 'Unassigned'}</p>
          </div> : !profileError && <form onSubmit={event => { event.preventDefault(); void run(() => submitRequest(name || signedInUser.displayName || '')); }} className="space-y-4">
            <p className="text-sm text-slate-600">Choose your club to request access. An administrator will assign your role and approve your account.</p>
            <label className="block text-xs font-semibold text-slate-700">Full name *<input required value={name || signedInUser.displayName || ''} onChange={event => setName(event.target.value)} className={inputClass} /></label>
            {clubSelect}
            <button disabled={busy || !clubId} className="w-full rounded-lg bg-blue-900 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Submitting…' : 'Request approval'}</button>
          </form>}
          <button disabled={busy} onClick={() => void run(async () => { await signOut(auth); setName(''); setClubId(''); setPassword(''); onClose(); })} className="flex items-center gap-2 text-sm font-semibold text-rose-700"><LogOut className="h-4 w-4" />Sign out</button>
        </> : <>
          <button disabled={busy} onClick={() => void run(async () => {
            const provider = new GoogleAuthProvider();
            provider.setCustomParameters({ prompt: 'select_account' });
            await signInWithPopup(auth, provider);
          })} className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50">{busy ? 'Please wait…' : 'Continue with Google'}</button>
          <p className="text-center text-xs text-slate-500">Or use email and password</p>
          <div className="flex gap-4 border-b border-slate-200 text-sm font-semibold">{(['signin', 'register'] as const).map(value => <button key={value} onClick={() => { setTab(value); setError(''); }} className={`pb-2 ${tab === value ? 'border-b-2 border-blue-900 text-blue-900' : 'text-slate-500'}`}>{value === 'signin' ? 'Sign in' : 'Create account'}</button>)}</div>
          <form onSubmit={event => { event.preventDefault(); void run(async () => {
            if (tab === 'signin') { await signInWithEmailAndPassword(auth, email.trim(), password); }
            else {
              if (!availableClubs.some(club => club.id === clubId)) return;
              await createUserWithEmailAndPassword(auth, email.trim(), password);
              await submitRequest(name);
            }
          }); }} className="space-y-4">
            {tab === 'register' && <label className="block text-xs font-semibold text-slate-700">Full name *<input required value={name} onChange={event => setName(event.target.value)} autoComplete="name" className={inputClass} /></label>}
            <label className="block text-xs font-semibold text-slate-700">Email *<input type="email" required value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" className={inputClass} /></label>
            <label className="block text-xs font-semibold text-slate-700">Password *<input type="password" required minLength={tab === 'register' ? 6 : undefined} value={password} onChange={event => setPassword(event.target.value)} autoComplete={tab === 'signin' ? 'current-password' : 'new-password'} className={inputClass} /></label>
            {tab === 'register' && <>{clubSelect}<p className="text-xs text-slate-500">New accounts need admin approval. Your administrator assigns your role.</p></>}
            <button disabled={busy || (tab === 'register' && !clubId)} className="w-full rounded-lg bg-blue-900 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Please wait…' : tab === 'signin' ? 'Sign in' : 'Create account & request approval'}</button>
          </form>
        </>}
      </div>
    </div>
  </div>;
};
