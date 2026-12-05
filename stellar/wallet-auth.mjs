import { createHash, randomBytes } from 'node:crypto';
import { Keypair, StrKey } from '@stellar/stellar-sdk';

const challengeTtl = 120;
const sessionTtl = 900;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const signaturePattern = /^[A-Za-z0-9+/]{86}==$/;
const maxChallenges = 2_048;
const maxSessions = 4_096;

export class MobileApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const invalidProof = () => new MobileApiError(401, 'invalid_wallet_proof', 'Start a new wallet sign-in.');
const expiredSession = () => new MobileApiError(401, 'session_required', 'Sign in with your Stellar Testnet wallet.');
const digest = (value) => createHash('sha256').update(value, 'utf8').digest();
const token = () => randomBytes(32).toString('base64url');

// SEP-53 uses a message-specific prefix before hashing, so these signatures
// cannot be repurposed as Stellar transaction signatures.
export function walletMessageHash(message) {
  return digest(`Stellar Signed Message:\n${message}`);
}

export function walletAuth({ audience, now = () => Math.floor(Date.now() / 1000) }) {
  const origin = new URL(audience);
  if (origin.protocol !== 'https:' || origin.username || origin.password ||
      origin.pathname !== '/' || origin.search || origin.hash) {
    throw new TypeError('The mobile API audience must be its HTTPS origin.');
  }
  const challenges = new Map();
  const sessions = new Map();

  function prune(entries) {
    const time = now();
    for (const [id, entry] of entries) {
      if (entry.expiresAt <= time) entries.delete(id);
    }
  }

  return {
    challenge(wallet) {
      if (typeof wallet !== 'string' || !StrKey.isValidEd25519PublicKey(wallet)) {
        throw new MobileApiError(400, 'invalid_wallet', 'Enter a valid Stellar public address.');
      }
      prune(challenges);
      if (challenges.size >= maxChallenges) {
        throw new MobileApiError(429, 'try_later', 'Wallet sign-in is busy. Try again shortly.');
      }
      const nonce = token();
      const expiresAt = now() + challengeTtl;
      const message = [
        'Sign in to ClockIn on Stellar Testnet',
        `Audience: ${origin.origin}`,
        `Wallet: ${wallet}`,
        `Network: stellar:testnet`,
        `Nonce: ${nonce}`,
        `Expires: ${new Date(expiresAt * 1000).toISOString()}`,
      ].join('\n');
      challenges.set(nonce, { wallet, message, expiresAt });
      return { nonce, message, expiresAt };
    },

    exchange({ nonce, wallet, signature }) {
      prune(challenges);
      const challenge = typeof nonce === 'string' && tokenPattern.test(nonce) && challenges.get(nonce);
      if (!challenge || challenge.wallet !== wallet ||
          typeof signature !== 'string' || !signaturePattern.test(signature)) throw invalidProof();

      const signed = Buffer.from(signature, 'base64');
      if (signed.toString('base64') !== signature ||
          !Keypair.fromPublicKey(wallet).verify(walletMessageHash(challenge.message), signed)) {
        throw invalidProof();
      }
      // Verification and consumption have no await between them. A concurrent
      // HTTP request cannot exchange the same challenge a second time.
      challenges.delete(nonce);
      prune(sessions);
      if (sessions.size >= maxSessions) {
        throw new MobileApiError(429, 'try_later', 'Wallet sign-in is busy. Try again shortly.');
      }
      const session = token();
      const expiresAt = now() + sessionTtl;
      sessions.set(digest(session).toString('hex'), { wallet, expiresAt });
      return { token: session, expiresAt };
    },

    walletFor(authorization) {
      const value = typeof authorization === 'string' && authorization.startsWith('Bearer ')
        ? authorization.slice(7) : '';
      if (!tokenPattern.test(value)) throw expiredSession();
      const key = digest(value).toString('hex');
      const session = sessions.get(key);
      if (!session || session.expiresAt <= now()) {
        sessions.delete(key);
        throw expiredSession();
      }
      return session.wallet;
    },
  };
}
