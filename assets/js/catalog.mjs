// Demonstration values in euro cents. Confirm the price list and shipping before launch.
export const delivery = { fee: 490, freeFrom: 3900 };
export const products = [
  {
    id: 'filet-de-poulet', name: 'Filet de poulet', animal: 'Chat', price: 690,
    color: 'sage', photo: 'duo-1280.webp', front: 'poulet-800.webp',
    description: 'Des éclats de filet de poulet, légers et faciles à partager. Repérez la boîte verte et sa silhouette de chat.',
  },
  {
    id: 'filet-de-dinde', name: 'Filet de dinde', animal: 'Chien', price: 790,
    color: 'blue', photo: 'dinde-1160.webp', grams: 28, ingredient: 'filet de poitrine de dinde',
    description: 'Dans la boîte bleue, des morceaux de poitrine de dinde. Leur structure fibreuse reste visible à travers la fenêtre.',
  },
  {
    id: 'foie-de-poulet', name: 'Foie de poulet', animal: 'Chat', price: 590,
    color: 'pink', photo: 'duo-1280.webp', grams: 28, label: 'etiquette-poulet-1440.webp',
    description: 'De petits morceaux de foie de poulet, reconnaissables à leur couleur brune. La bande rose identifie cette recette pour chat.',
    analysis: ['72,0','18,4','5,3','3,4','1,3'],
  },
  {
    id: 'gesiers-de-dinde', name: 'Gésiers de dinde', animal: 'Chien', price: 650,
    color: 'red', photo: 'gesiers-720.webp', grams: 28, label: 'etiquette-dinde-1440.webp',
    description: 'Des gésiers de dinde en morceaux irréguliers. Cherchez la silhouette rouge du chien sur la boîte.',
    analysis: ['78,4','16,2','3,7','3,2','2,6'],
  },
];

const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
export const money = cents => euros.format(cents / 100);
export const byId = id => products.find(p => p.id === id);
export const maximum = 20;
export function quote(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > products.length) return null;
  const seen = new Set();
  let subtotal = 0;
  for (const line of lines) {
    const p = byId(line?.id);
    if (!p || seen.has(p.id) || !Number.isInteger(line.quantity) ||
        line.quantity < 1 || line.quantity > maximum) return null;
    seen.add(p.id);
    subtotal += p.price * line.quantity;
  }
  const shipping = subtotal >= delivery.freeFrom ? 0 : delivery.fee;
  return { subtotal, shipping, total: subtotal + shipping };
}

export const carriers = new Map([
  ['laposte', 'La Poste'], ['chronopost', 'Chronopost'], ['mondialrelay', 'Mondial Relay'],
]);
export const labels = {simulated:'Paiement simulé',pending:'Paiement en attente',paid:'Paiement test confirmé',
  cancelled:'Commande annulée',preparing:'En préparation',sent:'Expédiée',refunded:'Remboursement simulé'};

export function validToken(token) {
  return typeof token === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(token);
}
export const sampleContact = Object.freeze({
  name:'Camille Test',email:'camille@example.com',street:'1 rue Exemple',postcode:'75001',city:'Paris'
});
