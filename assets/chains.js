// Chain list. Our endpoints first; official and community ones (from the cosmos chain-registry) are fallbacks.
// To add a chain: copy a block, set its endpoints, denom and colour.
export const CHAINS = [
  {
    id: 'luxa', logo: 'assets/logos/luxa.png', name: 'LUXA Network', short: 'LX', chainId: 'luxa-1', network: 'mainnet',
    links: { web: 'https://luxaecosystem.xyz', x: 'https://x.com/luxaecosystem', telegram: 'https://t.me/LuxaCommunity', discord: 'https://discord.gg/uTFweju28M' },
    color: '#1d8fd8', denom: 'uluxa', symbol: 'LUXA', decimals: 6, prefix: 'luxa',
    guide: 'https://vickypulsican.com/guide.html?g=luxa-validator',
    about: 'LUXA is a Cosmos SDK mainnet with CosmWasm smart contracts. Its LUXA token pays fees and secures the chain through proof-of-stake.',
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
    id: 'genesisl1', logo: 'assets/logos/genesisl1.png', name: 'GenesisL1', short: 'L1', chainId: 'genesis_29-2', network: 'mainnet',
    links: { web: 'https://genesisl1.com', x: 'https://x.com/genesis_L1', telegram: 'https://t.me/Genesis_L1' }, coingecko: 'genesisl1',
    dex: { chain: 'base', pair: '0xde9ba4084bf0733a9d69e42e71e5fd140179df71', label: 'wL1 / USDC on Base' },
    statsUrls: ['https://api.gl1infra.online/gl1-stats.json', 'https://api.vicky.gl1infra.online/gl1-stats.json'],
    color: '#8b8b8b', denom: 'el1', symbol: 'L1', decimals: 18, prefix: 'genesis',
    guide: 'https://vickypulsican.com/guide.html?g=genesisl1-validator',
    about: 'GenesisL1 is a public, EVM-compatible Layer 1 for verifiable data, machine-learning models and digital assets. L1 is its native coin for gas, staking and governance.',
    ourValoper: 'genesisvaloper1hvan9p4ghg6xz26ksgw9vkhghkvxfq0shh60n2',
    // EVM chain (ethermint): Ethereum-style keys, coin type 60, eth signing in Keplr
    keplr: { coinType: 60, gas: { low: 50000000000, average: 50000000000, high: 100000000000 }, features: ['eth-address-gen', 'eth-key-sign'], pubKeyType: '/ethermint.crypto.v1.ethsecp256k1.PubKey', gasLimit: 300000 },
    stakeUrl: 'https://ping.pub/genesisL1/staking/{op}',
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
  {
    id: 'mucoin', logo: 'assets/logos/mucoin.png', name: 'MuCoin', short: 'MU', chainId: 'mucoin-1', network: 'mainnet',
    links: { discord: 'https://discord.gg/SueMUWyfqJ' },
    color: '#7c3aed', denom: 'umuc', symbol: 'MUC', decimals: 6, prefix: 'muc',
    guide: 'https://vickypulsican.com/guide.html?g=mucoin-validator',
    about: 'MuCoin is a Cosmos SDK mainnet. Its MUC token pays fees and secures the network through proof-of-stake.',
    ourValoper: 'mucvaloper1gjyc6xz6n5z26zdw0l60ynlt57uek7ak3d5pfm', stakeUrl: 'https://mucoin.org/staking?validator={op}',
    binary: 'mucoind', home: '$HOME/.mucoin', service: 'mucoind',
    endpoints: [
      { name: 'MuCoin official', rpc: 'https://rpc.mucoin.org', api: 'https://rest.mucoin.org' },
      { name: 'ANODE.TEAM', rpc: 'https://mucoin.rpc.m.anode.team', api: 'https://mucoin.api.m.anode.team' },
      { name: 'Vinjan', rpc: 'https://rpc-mucoin.vinjan-inc.com', api: 'https://api-mucoin.vinjan-inc.com' },
    ],
  },
  {
    id: 'redbelly', kind: 'evm', logo: 'assets/logos/redbelly.png', name: 'Redbelly', short: 'RB', chainId: '151', network: 'mainnet',
    links: { web: 'https://redbelly.network', x: 'https://x.com/RedbellyNetwork', telegram: 'https://t.me/redbellychat', discord: 'https://discord.com/invite/sxwBgwmdq6' }, coingecko: 'redbelly-network-token', nodes: true,
    color: '#e5383b', symbol: 'RBNT', decimals: 18,
    guide: 'https://vickypulsican.com/#networks',
    about: 'Redbelly is an EVM-compatible Layer 1 for compliant asset tokenisation, run by governor and candidate nodes with DBFT consensus. Data here comes from our own archive node through our indexer.',
    // EVM chains read our indexer API (indexer/evm_indexer.py), not the node
    endpoints: [
      { name: 'Vicky_Pulsican indexer', ours: true, idx: 'https://rbn-api.vickypulsican.com' },
    ],
  },
  {
    id: 'humanode', kind: 'substrate', logo: 'assets/logos/humanode.png', name: 'Humanode', short: 'HM', chainId: 'humanode', network: 'mainnet',
    links: { web: 'https://humanode.io', x: 'https://x.com/humanode_io', telegram: 'https://t.me/humanode', discord: 'https://link.humanode.io/chat' }, coingecko: 'humanode',
    color: '#6366f1', symbol: 'HMND', decimals: 18,
    guide: 'https://vickypulsican.com/#networks',
    about: 'Humanode is a Substrate chain where each validator is one verified human: nodes pass a private biometric scan (bioauth) to join the validator set. It also runs an EVM.',
    // our names for validator addresses (shown instead of the address)
    names: { hmsgiSFsdVZmJm3Jrbhq85tUvZP4rfH8zioVQ9rKjvc59q6QR: 'Vicky_Pulsican' },
    endpoints: [
      { name: 'Vicky_Pulsican indexer', ours: true, idx: 'https://hmnd-api.vickypulsican.com' },
    ],
  },
  {
    id: 'atlas', logo: 'assets/logos/atlas.png', name: 'Atlas DePIN', short: 'AT', chainId: 'itineraria-1', network: 'testnet',
    links: { discord: 'https://discord.gg/r3KPXrqK9D' },
    color: '#0d9488', denom: 'uatl', symbol: 'ATL', decimals: 6, prefix: 'atl',
    guide: 'https://vickypulsican.com/guide.html?g=atlas-depin-validator',
    about: 'Atlas DePIN is a testnet for decentralised physical infrastructure, where storage providers run next to the validators.',
    ourValoper: 'atlvaloper1sk775y3ln377fpr07q33yulup0srvktnz4tcn5',
    binary: 'atlasd', home: '$HOME/.atlas', service: 'atlasd',
    endpoints: [
      { name: 'Indonode', rpc: 'https://rpc.atlas-t.indonode.net', api: 'https://api.atlas-t.indonode.net' },
      { name: 'ANODE.TEAM', rpc: 'https://atlas.rpc.t.anode.team', api: 'https://atlas.api.t.anode.team' },
    ],
  },
  {
    id: 'worrell', logo: 'assets/logos/worrell.png', name: 'Worrell', short: 'WO', chainId: 'worrell-testnet-2', network: 'testnet',
    links: { web: 'https://worrellchain.com', telegram: 'https://t.me/worrellvalidators' },
    color: '#c2410c', denom: 'uworrell', symbol: 'WORRELL', decimals: 6, prefix: 'worrell',
    guide: 'https://vickypulsican.com/guide.html?g=worrell-testnet-2-validator',
    about: 'Worrell is a Cosmos SDK chain in public testnet (worrell-testnet-2), run by an open set of community validators.',
    ourValoper: '',
    binary: 'worrelld', home: '$HOME/.worrell', service: 'worrelld',
    endpoints: [
      { name: 'crptcpchk', rpc: 'https://worrell-rpc-t2.crptcpchk.com', api: 'https://worrell-api-t2.crptcpchk.com' },
      { name: 'ANODE.TEAM', rpc: 'https://worrell-2.rpc.t.anode.team', api: 'https://worrell-2.api.t.anode.team' },
    ],
  },
  {
    id: 'qedem', stack: 'Post-quantum EVM', logo: 'assets/logos/qedem.png', name: 'Qedem', short: 'QD', chainId: 'qedem-testnet-1', network: 'testnet',
    links: { web: 'https://qedem.org', x: 'https://x.com/qedemnetwork', telegram: 'https://t.me/qedemnet' },
    color: '#d4a23a', denom: 'aqdm', symbol: 'QDM', decimals: 18, prefix: 'cosmos',
    guide: 'https://vickypulsican.com/guide.html?g=qedem-validator',
    about: 'Qedem is a Cosmos EVM chain in public testnet whose validators sign every block with ML-DSA-65, the NIST post-quantum signature standard. Testnet QDM has no value.',
    ourValoper: 'cosmosvaloper1pqndf7vwqrkx0usyc4rgue4rddcpdhr952vq7g',
    // Cosmos EVM: Ethereum-style keys, coin type 60, eth signing in Keplr; gas floor 10 gwei
    keplr: { coinType: 60, gas: { low: 10000000000, average: 11250000000, high: 12656250000 }, features: ['eth-address-gen', 'eth-key-sign'], pubKeyType: '/cosmos.evm.crypto.v1.ethsecp256k1.PubKey', gasLimit: 300000 },
    binary: 'ownershipd-pq', home: '$HOME/.qedem', service: 'qedemd',
    endpoints: [
      { name: 'Qedem official', rpc: 'https://rpc.qedem.net/comet', api: 'https://rpc.qedem.net/rest' },
    ],
  },
  {
    id: 'qubit', kind: 'qubit', stack: 'Post-quantum L1', ourValidatorId: '40f18cd550f1b7e8', logo: 'assets/logos/qubit.png', name: 'Qubit', short: 'QB', chainId: 'qubit-testnet-1', network: 'testnet',
    links: { web: 'https://github.com/qubit-labs-inc/qubit-chain', x: 'https://x.com/Qubit_protocol', discord: 'https://discord.gg/QTYzNhs2M9' },
    color: '#8b5cf6', symbol: 'QBT', decimals: 18,
    guide: 'https://vickypulsican.com/guide.html?g=qubit-validator',
    about: 'Qubit is a post-quantum Layer 1 in public testnet: its validators sign blocks with post-quantum keys. Data here comes from our own node through our recorder.',
    // reads our recorder API (indexer/qubit_recorder.py), not the node
    endpoints: [
      { name: 'Vicky_Pulsican recorder', ours: true, idx: 'https://qbt-api.vickypulsican.com' },
    ],
  },
];
export const chainById = (id) => CHAINS.find((c) => c.id === id);
