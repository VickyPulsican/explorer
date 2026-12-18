// Chain list. Our endpoints first; official and community ones (from the cosmos chain-registry) are fallbacks.
// To add a chain: copy a block, set its endpoints, denom and colour.
export const CHAINS = [
  {
    id: 'luxa', name: 'LUXA Network', short: 'LX', chainId: 'luxa-1', network: 'mainnet',
    color: '#1d8fd8', denom: 'uluxa', symbol: 'LUXA', decimals: 6, prefix: 'luxa',
    guide: 'https://vickypulsican.com/guide.html',
    ourValoper: 'luxavaloper1y7jqye7t7v5s6aa2960s4xq4lqsy6glaseky77',
    endpoints: [
      { name: 'Vicky_Pulsican', ours: true, rpc: 'https://luxa-rpc.vickypulsican.com', api: 'https://luxa-api.vickypulsican.com' },
      { name: 'LUXA official', rpc: 'https://rpc.luxaecosystem.xyz', api: 'https://api.luxaecosystem.xyz' },
      { name: 'UTSA', rpc: 'https://t-luxa.rpc.utsa.tech', api: 'https://t-luxa.api.utsa.tech' },
      { name: 'ValidatorSG', rpc: 'https://luxa-rpc.validatorsg.com', api: 'https://luxa-api.validatorsg.com' },
      { name: 'OneNov', rpc: 'https://luxa-rpc.onenov.xyz', api: 'https://luxa-api.onenov.xyz' },
      { name: 'NodeSafe', rpc: 'https://rpc.nodesafe-app.xyz/luxa', api: 'https://api.nodesafe-app.xyz/luxa' },
      { name: 'ANODE.TEAM', rpc: 'https://luxa.rpc.m.anode.team', api: 'https://luxa.api.m.anode.team' },
    ],
  },
  {
    id: 'genesisl1', name: 'GenesisL1', short: 'L1', chainId: 'genesis_29-2', network: 'mainnet',
    color: '#8b8b8b', denom: 'el1', symbol: 'L1', decimals: 18, prefix: 'genesis',
    guide: 'https://vickypulsican.com/guide.html',
    ourValoper: '',
    endpoints: [
      { name: 'GL1Infra #1', ours: true, rpc: 'https://rpc.gl1infra.online', api: 'https://api.gl1infra.online' },
      { name: 'GL1Infra #2', ours: true, rpc: 'https://rpc.vicky.gl1infra.online', api: 'https://api.vicky.gl1infra.online' },
      { name: 'GenesisL1 official', rpc: 'https://26657.genesisl1.org', api: 'https://api.genesisl1.org' },
      { name: 'GenesisL1 official #2', rpc: 'https://26657.genesisl1.org', api: 'https://1317.genesisl1.org' },
    ],
  },
];
export const chainById = (id) => CHAINS.find((c) => c.id === id);
