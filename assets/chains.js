// Chain list. Our endpoints first; official and community ones (from the cosmos chain-registry) are fallbacks.
// To add a chain: copy a block, set its endpoints, denom and colour.
export const CHAINS = [
  {
    id: 'luxa', name: 'LUXA Network', short: 'LX', chainId: 'luxa-1', network: 'mainnet',
    color: '#1d8fd8', denom: 'uluxa', symbol: 'LUXA', decimals: 6, prefix: 'luxa',
    guide: 'https://vickypulsican.com/guide.html',
    ourValoper: 'luxavaloper1y7jqye7t7v5s6aa2960s4xq4lqsy6glaseky77',
    binary: 'luxad', home: '$HOME/.luxa', service: 'luxad',
    // Keplr: lets visitors delegate from the explorer (coin type and gas prices from the cosmos chain-registry)
    keplr: { coinType: 118, gas: { low: 0.01, average: 0.025, high: 0.04 } },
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
    binary: 'genesisd', home: '$HOME/.genesisd', service: 'genesisd',
    // GenesisL1's REST block endpoints do not answer reliably, so blocks and heights come from CometBFT RPC
    blocksVia: 'rpc',
    endpoints: [
      { name: 'GL1Infra #1', ours: true, rpc: 'https://rpc.gl1infra.online', api: 'https://api.gl1infra.online' },
      { name: 'GL1Infra #2', ours: true, rpc: 'https://rpc.vicky.gl1infra.online', api: 'https://api.vicky.gl1infra.online' },
      { name: 'GenesisL1 official', rpc: 'https://26657.genesisl1.org', api: 'https://1317.genesisl1.org' },
      { name: 'UTSA', rpc: 'https://genesisl1.rpc.utsa.tech', api: 'https://genesisl1.api.utsa.tech' },
      { name: 'LCserve', rpc: 'https://rpc.lcserve.net', api: 'https://lcd.lcserve.net' },
      { name: 'cosmos.directory', rpc: 'https://rpc.cosmos.directory/genesisl1', api: 'https://rest.cosmos.directory/genesisl1' },
      { name: 'LiveRaven archive', rpc: 'https://gl1x-archive.rpc.liveraven.net', api: '' },
    ],
  },
];
export const chainById = (id) => CHAINS.find((c) => c.id === id);
