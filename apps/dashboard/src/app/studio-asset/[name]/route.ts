import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Sert l'étude d'assiette uniquement pour la démonstration locale en développement.
 * Aucune image de démonstration n'est exposée en production ni copiée dans les assets du produit.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ name: string }> },
): Promise<Response> {
  if (process.env.NODE_ENV === 'production') {
    return new Response('Not found', { status: 404 });
  }
  const { name } = await context.params;
  if (name !== '01-studio.jpg') {
    return new Response('Not found', { status: 404 });
  }
  try {
    const filePath = path.resolve(process.cwd(), '../../docs/studio/ressources-demo/01-studio.jpg');
    const bytes = await readFile(filePath);
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
