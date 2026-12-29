import { expect, it } from 'vitest';
import { renderMarketingTemplate, templateCustomer } from '../marketing-campaign.service';

const rendre = (template: string, nom: string | null) =>
  renderMarketingTemplate(template, {
    customer: templateCustomer(nom),
    restaurant: { name: 'La Maison' },
    reservationLink: 'https://r.test',
    unsubscribeUrl: 'https://d.test',
  });

it.each([
  ['Bonjour {{customer.firstName}},\n\nJeudi midi', 'Bonjour,\n\nJeudi midi'],
  ['Bonjour {{ customer.name }}, une table', 'Bonjour, une table'],
  ['{{customer.firstName}}, une table vous attend', 'Une table vous attend'],
  ['Merci {{customer.firstName}} pour votre visite.', 'Merci pour votre visite.'],
  ['Joyeux anniversaire {{customer.firstName}} !', 'Joyeux anniversaire !'],
  ['{{restaurant.name}} : {{reservationLink}}', 'La Maison : https://r.test'],
])('sans nom : %j devient %j', (template, attendu) => {
  for (const nom of [null, '', '  ', 'Client', 'client']) {
    expect(rendre(template, nom)).toBe(attendu);
  }
});

it('avec un nom, le texte du gérant ne change pas', () => {
  expect(rendre('Bonjour {{customer.firstName}},', ' Camille Fictif ')).toBe('Bonjour Camille,');
  expect(rendre('Bonjour {{customer.name}},', 'Clientine Petit')).toBe('Bonjour Clientine Petit,');
});
