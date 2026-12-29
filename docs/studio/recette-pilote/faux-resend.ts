/** Faux Resend sur 127.0.0.1 : le vrai SDK et le vrai `sendEmail` l'appellent en HTTP. */
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type Appel = {
  id: string;
  to: string;
  subject: string;
  html: string;
  from: string;
  headers: Record<string, string>;
  attachments?: { content_id?: string; contentId?: string; content: string }[];
  issue: Issue;
};
/** `accepte` : identifiant rendu. `coupe` : pris en compte, réponse perdue. `retenu` : aucune réponse. */
export type Issue = 'accepte' | 'coupe' | 'retenu';

export async function demarrerFauxResend() {
  const appels: Appel[] = [];
  const etat = { regle: (_to: string): Issue => 'accepte' };
  const serveur = http.createServer((req, res) => {
    let corps = '';
    req.on('data', (morceau) => (corps += morceau));
    req.on('end', () => {
      const message = JSON.parse(corps) as Omit<Appel, 'id' | 'issue'> & { to: string | string[] };
      const to = Array.isArray(message.to) ? message.to[0] : message.to;
      const issue = etat.regle(to);
      const id = `faux-${randomUUID()}`;
      appels.push({ ...message, to, id, issue });
      if (issue === 'coupe') return void req.socket.destroy();
      if (issue === 'retenu') return;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id }));
    });
  });
  await new Promise<void>((resolve) => serveur.listen(0, '127.0.0.1', resolve));
  serveur.unref();
  return {
    url: `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`,
    appels,
    /** Repart de zéro ; `regle` choisit l'issue selon le destinataire. */
    remettre(regle: (to: string) => Issue = () => 'accepte') {
      appels.length = 0;
      etat.regle = regle;
    },
  };
}
