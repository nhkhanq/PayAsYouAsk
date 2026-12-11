// Replies of fnn 0.10.1 (README = crates/fiber-lib/src/rpc/README.md at v0.10.1). Recorded replies
// hold only devnet data; the preimages below are throwaway values made for these fixtures.
import type { CkbJsonRpcTransaction } from "#src/rpc-types.ts";

export const FIXTURE_FNN_VERSION = "0.10.1";
export const FIXTURE_PREIMAGE =
  "0x2222222222222222222222222222222222222222222222222222222222222222";
export const FIXTURE_HOLD_PREIMAGE =
  "0x3333333333333333333333333333333333333333333333333333333333333333";

export const NODE_INFO = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    result: {
      version: "0.10.1",
      commit_hash: "d9b6bbd 2026-11-14",
      pubkey: "031aadb710dd3404a2ef116c95a655517e9ed6312a56b2d20b3ed4a900802f253f",
      features: [
        "GOSSIP_QUERIES_REQUIRED",
        "BASIC_MPP_REQUIRED",
        "TRAMPOLINE_ROUTING_REQUIRED",
        "CHANNEL_V2_OPTIONAL",
      ],
      node_name: "charlie",
      addresses: [
        "/ip4/0.0.0.0/tcp/8228/p2p/QmXgH1FQRcmNPLDeUucqgxHy1BzULEo7Am4mgCwqzjZL4H",
        "/ip4/0.0.0.0/tcp/8228/ws/p2p/QmXgH1FQRcmNPLDeUucqgxHy1BzULEo7Am4mgCwqzjZL4H",
        "/dns4/charlie/tcp/8228/p2p/QmXgH1FQRcmNPLDeUucqgxHy1BzULEo7Am4mgCwqzjZL4H",
      ],
      chain_hash: "0x8281c23f0388b5b6c1dada60abe5cb855b0d3ee13da2441d85fa6c4b0539c0fc",
      open_channel_auto_accept_min_ckb_funding_amount: "0x2540be400",
      auto_accept_channel_ckb_funding_amount: "0x2540be400",
      default_funding_lock_script: {
        code_hash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
        hash_type: "type",
        args: "0xbd67a621773f788603d81fec8162329e56d7cfe8",
      },
      tlc_expiry_delta: "0xdbba00",
      tlc_min_value: "0x0",
      tlc_fee_proportional_millionths: "0x3e8",
      channel_count: "0x1",
      pending_channel_count: "0x0",
      peers_count: "0x2",
      udt_cfg_infos: [
        {
          name: "RUSD",
          script: {
            code_hash: "0xe1e354d6d643ad42724d40967e334984534e0367405c5ae42a9d7d63d77df419",
            hash_type: "data",
            args: "0x.*",
          },
          auto_accept_amount: "0x1",
          cell_deps: [
            {
              cell_dep: {
                out_point: {
                  tx_hash: "0x137bcc9cc96fbc0d962860fc48eb06f06616bc8e6e24f7f333dcf7b0d2810769",
                  index: "0x8",
                },
                dep_type: "code",
              },
            },
          ],
        },
      ],
    },
  },
};

export const LIST_CHANNELS = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 2,
    result: {
      channels: [
        {
          channel_id: "0x3172c3a9a021a144c36fc230bacab642d64c25ca4cf0d9b0ed16ae71b37a1768",
          is_public: true,
          is_acceptor: true,
          is_one_way: false,
          channel_outpoint:
            "0x01ce4a057e022c3af3c50c9580b1beacafccf9a953f11546cfb6233339ab513200000000",
          pubkey: "03e25e060e8ac7db59fb075ca3509928b025e790f3db2158ba9e6d54c32f6ace03",
          funding_udt_type_script: null,
          state: {
            state_name: "ChannelReady",
          },
          local_balance: "0x306dc4200",
          offered_tlc_balance: "0x0",
          remote_balance: "0x649534e00",
          received_tlc_balance: "0x0",
          pending_tlcs: [
            {
              id: "0xc",
              amount: "0x3b9aca00",
              payment_hash: "0x4f694cb6c63435c49fb1b2efb05ee72d478b35c3d1c8496da9a4fe807e9110fe",
              expiry: "0x1a2046a45a2",
              forwarding_channel_id: null,
              forwarding_tlc_id: null,
              status: {
                Inbound: "RemoveAckConfirmed",
              },
            },
          ],
          latest_commitment_transaction_hash:
            "0x8cb37221078d8cd328dd8eaea8c892faef39a49ed7c4a2702e3dd0c65daf41df",
          created_at: "0x1a2021d7fde",
          enabled: true,
          tlc_expiry_delta: "0xdbba00",
          tlc_fee_proportional_millionths: "0x3e8",
          shutdown_transaction_hash: null,
          failure_detail: null,
        },
      ],
    },
  },
};

export const LIST_CHANNELS_INVALID_PARAMS = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 14,
    error: {
      code: -32602,
      message: "Invalid params",
      data:
        "failed to decode hex string zz: InvalidHexCharacter { c: 'z', index: 0 }" +
        " at line 1 column 15",
    },
  },
};

export const GRAPH_CHANNELS = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 3,
    result: {
      channels: [
        {
          channel_outpoint:
            "0xf098d1b0a2927df1915bce95b396db7e57c5a8a6c3ff6d7c87b88ff196475f6c00000000",
          node1: "0312727aed0681b917a29499fd3166143f727a85b1c4c78a6695a6e2c3d6585f78",
          node2: "03e25e060e8ac7db59fb075ca3509928b025e790f3db2158ba9e6d54c32f6ace03",
          created_timestamp: "0x1a2021d72ca",
          update_info_of_node1: {
            timestamp: "0x1a24133ec90",
            enabled: true,
            outbound_liquidity: null,
            tlc_expiry_delta: "0xdbba00",
            tlc_minimum_value: "0x0",
            fee_rate: "0x3e8",
          },
          update_info_of_node2: {
            timestamp: "0x1a24133ec8b",
            enabled: true,
            outbound_liquidity: null,
            tlc_expiry_delta: "0xdbba00",
            tlc_minimum_value: "0x0",
            fee_rate: "0x3e8",
          },
          capacity: "0x9502f9000",
          chain_hash: "0x8281c23f0388b5b6c1dada60abe5cb855b0d3ee13da2441d85fa6c4b0539c0fc",
          udt_type_script: null,
        },
        {
          channel_outpoint:
            "0x01ce4a057e022c3af3c50c9580b1beacafccf9a953f11546cfb6233339ab513200000000",
          node1: "031aadb710dd3404a2ef116c95a655517e9ed6312a56b2d20b3ed4a900802f253f",
          node2: "03e25e060e8ac7db59fb075ca3509928b025e790f3db2158ba9e6d54c32f6ace03",
          created_timestamp: "0x1a2021d831c",
          update_info_of_node1: {
            timestamp: "0x1a24133ec30",
            enabled: true,
            outbound_liquidity: null,
            tlc_expiry_delta: "0xdbba00",
            tlc_minimum_value: "0x0",
            fee_rate: "0x3e8",
          },
          update_info_of_node2: {
            timestamp: "0x1a24133ec2d",
            enabled: true,
            outbound_liquidity: null,
            tlc_expiry_delta: "0xdbba00",
            tlc_minimum_value: "0x0",
            fee_rate: "0x3e8",
          },
          capacity: "0x9502f9000",
          chain_hash: "0x8281c23f0388b5b6c1dada60abe5cb855b0d3ee13da2441d85fa6c4b0539c0fc",
          udt_type_script: null,
        },
      ],
      last_cursor:
        "0x000001a2021d831c0001ce4a057e022c3af3c50c9580b1beacafccf9a953f11546cfb6" +
        "233339ab513200000000",
    },
  },
};

export const GRAPH_CHANNELS_INVALID_PARAMS = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 18,
    error: {
      code: -32602,
      message: "Invalid params",
      data:
        'invalid value: string "zz", expected a 0x-prefixed hex string at line 1 ' + "column 13",
    },
  },
};

export const NEW_INVOICE_SHA256 = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 4,
    result: {
      invoice_address:
        "fibd1000000001ph3pmc3p86xgfw0pnm6vktfxyl68ep6x03urzv9t5hr5rja8p7pcsh4lqf" +
        "3kpadwevc7z376v884e9qqx7n0f2tp36qm0kac5h8l8lrtm0ptgqrkzuqjtpa9wl65cgedx8" +
        "eescmxmjac9ne3f6j8e9paue6kua4zrth49rph2dqyck4x63tqfzpjqyqpdhnkksd9xkptc8" +
        "vrse8ajft0rk82u3pxhallz4dvhqz8uj85q0rkfl43ta7q7g0qjmnmfpgp3j5dk9up7wqvf4" +
        "nr8msytqfkg6cgpfn3ua3rmsg83j5s3fdpy7rlqp8p42jnmkvq3m09exflspkxy44l",
      invoice: {
        currency: "Fibd",
        amount: "0x5f5e100",
        signature:
          "02071c120714000f0316091f15110b1d1e001e080f00121b131b090108011112140d1605" +
          "1c011e0e000c09151303071b10040b000916081a1808010913111c1d11031b1008071112" +
          "141011090d01041e031f00010701150a12131b160c00111b0f051906091f1001",
        data: {
          timestamp: "0x1a242cbe930",
          payment_hash: "0x9f72ea0cf49536e3c66c787f705186df9a4378083753ae9536d65b3ad7fcddc4",
          attrs: [
            {
              description: "fixture",
            },
            {
              expiry_time: "0xe10",
            },
            {
              final_htlc_minimum_expiry_delta: "0x927c00",
            },
            {
              hash_algorithm: "sha256",
            },
            {
              payee_public_key:
                "031aadb710dd3404a2ef116c95a655517e9ed6312a56b2d20b3ed4a900802f253f",
            },
          ],
        },
      },
    },
  },
};

export const NEW_INVOICE_HOLD = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 11,
    result: {
      invoice_address:
        "fibd500000001p5902zhcvajgfw0pnm6vk9yz56y5488837xfrc0dxqc2gxjehlgvfu9kl8c" +
        "tp99x9n807ux3fux0v0ln9t86yxdxmmamtreksc85xyd2j4yy6sczmkyfxam572ugcrcfqv8" +
        "2dgr66qz5jl23yn9g87w4hzg5zec8ddjy3gfje0mr4a4g0vk6j3z99r38k78ael7n5uevesq" +
        "n5dejjve9glyvd5r74eema37thjtlegvurerwnyvj5k2hskrq3knvdfl4wfrvpycgsu93w3m" +
        "37vtsrf9v4ppp66uk3ara4unxq2p6xcpndhe5m",
      invoice: {
        currency: "Fibd",
        amount: "0x2faf080",
        signature:
          "13140d1912120c1905081f040c0d14031e1519191b1d111e0b17120b1f19080c1c031903" +
          "0e13040c1214160a17101603001116130c0d091f150e09030c01041808101c05110e111b" +
          "111e0c0b100309050c150101011a1a1c16111d031d151c1306000a011a061801",
        data: {
          timestamp: "0x1a242cc5501",
          payment_hash: "0xdeb0e38ced1e41de6f92e70e80c418d2d356afaaa99e26f5939dbc7d3ef4772a",
          attrs: [
            {
              expiry_time: "0xe10",
            },
            {
              final_htlc_minimum_expiry_delta: "0x927c00",
            },
            {
              hash_algorithm: "sha256",
            },
            {
              payee_public_key:
                "031aadb710dd3404a2ef116c95a655517e9ed6312a56b2d20b3ed4a900802f253f",
            },
          ],
        },
      },
    },
  },
};

export const NEW_INVOICE_EXISTS = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 5,
    error: {
      code: -32000,
      message: "invoice already exists",
    },
  },
};

export const GET_INVOICE_OPEN = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 6,
    result: {
      invoice_address:
        "fibd1000000001ph3pmc3p86xgfw0pnm6vktfxyl68ep6x03urzv9t5hr5rja8p7pcsh4lqf" +
        "3kpadwevc7z376v884e9qqx7n0f2tp36qm0kac5h8l8lrtm0ptgqrkzuqjtpa9wl65cgedx8" +
        "eescmxmjac9ne3f6j8e9paue6kua4zrth49rph2dqyck4x63tqfzpjqyqpdhnkksd9xkptc8" +
        "vrse8ajft0rk82u3pxhallz4dvhqz8uj85q0rkfl43ta7q7g0qjmnmfpgp3j5dk9up7wqvf4" +
        "nr8msytqfkg6cgpfn3ua3rmsg83j5s3fdpy7rlqp8p42jnmkvq3m09exflspkxy44l",
      invoice: {
        currency: "Fibd",
        amount: "0x5f5e100",
        signature:
          "02071c120714000f0316091f15110b1d1e001e080f00121b131b090108011112140d1605" +
          "1c011e0e000c09151303071b10040b000916081a1808010913111c1d11031b1008071112" +
          "141011090d01041e031f00010701150a12131b160c00111b0f051906091f1001",
        data: {
          timestamp: "0x1a242cbe930",
          payment_hash: "0x9f72ea0cf49536e3c66c787f705186df9a4378083753ae9536d65b3ad7fcddc4",
          attrs: [
            {
              description: "fixture",
            },
            {
              expiry_time: "0xe10",
            },
            {
              final_htlc_minimum_expiry_delta: "0x927c00",
            },
            {
              hash_algorithm: "sha256",
            },
            {
              payee_public_key:
                "031aadb710dd3404a2ef116c95a655517e9ed6312a56b2d20b3ed4a900802f253f",
            },
          ],
        },
      },
      status: "Open",
    },
  },
};

export const GET_INVOICE_NOT_FOUND = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 10,
    error: {
      code: -32000,
      message: "invoice not found",
    },
  },
};

export const CANCEL_INVOICE_CANCELLED = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 7,
    result: {
      invoice_address:
        "fibd1000000001ph3pmc3p86xgfw0pnm6vktfxyl68ep6x03urzv9t5hr5rja8p7pcsh4lqf" +
        "3kpadwevc7z376v884e9qqx7n0f2tp36qm0kac5h8l8lrtm0ptgqrkzuqjtpa9wl65cgedx8" +
        "eescmxmjac9ne3f6j8e9paue6kua4zrth49rph2dqyck4x63tqfzpjqyqpdhnkksd9xkptc8" +
        "vrse8ajft0rk82u3pxhallz4dvhqz8uj85q0rkfl43ta7q7g0qjmnmfpgp3j5dk9up7wqvf4" +
        "nr8msytqfkg6cgpfn3ua3rmsg83j5s3fdpy7rlqp8p42jnmkvq3m09exflspkxy44l",
      invoice: {
        currency: "Fibd",
        amount: "0x5f5e100",
        signature:
          "02071c120714000f0316091f15110b1d1e001e080f00121b131b090108011112140d1605" +
          "1c011e0e000c09151303071b10040b000916081a1808010913111c1d11031b1008071112" +
          "141011090d01041e031f00010701150a12131b160c00111b0f051906091f1001",
        data: {
          timestamp: "0x1a242cbe930",
          payment_hash: "0x9f72ea0cf49536e3c66c787f705186df9a4378083753ae9536d65b3ad7fcddc4",
          attrs: [
            {
              description: "fixture",
            },
            {
              expiry_time: "0xe10",
            },
            {
              final_htlc_minimum_expiry_delta: "0x927c00",
            },
            {
              hash_algorithm: "sha256",
            },
            {
              payee_public_key:
                "031aadb710dd3404a2ef116c95a655517e9ed6312a56b2d20b3ed4a900802f253f",
            },
          ],
        },
      },
      status: "Cancelled",
    },
  },
};

export const CANCEL_INVOICE_NOT_OPEN = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 8,
    error: {
      code: -32000,
      message: "invoice can not be canceled, current status: Cancelled",
    },
  },
};

export const SETTLE_INVOICE_OK = {
  source: "constructed from README:765 (returns None)",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    result: null,
  },
};

export const SETTLE_INVOICE_CANCELLED = {
  source: "constructed from a devnet fnn 0.10.1 reply text, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    error: {
      code: -32000,
      message: "Invoice is already cancelled",
    },
  },
};

export const OPEN_CHANNEL_OK = {
  source: "constructed from README:262",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    result: {
      temporary_channel_id: "0x5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a",
    },
  },
};

export const UPDATE_CHANNEL_OK = {
  source: "constructed from README:370 (returns None)",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    result: null,
  },
};

export const SHUTDOWN_CHANNEL_OK = {
  source: "constructed from README:347 (returns None)",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    result: null,
  },
};

export const UNAUTHORIZED = {
  source: "constructed from api-reference/index.mdx:88",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    error: {
      code: -32999,
      message: "Unauthorized",
    },
  },
};

export const CONNECT_PEER_OK = {
  source: "constructed from README:1018 (returns None)",
  reply: { jsonrpc: "2.0", id: 1, result: null },
};

export const LIST_PEERS = {
  source: "constructed from README:1059 and 1649 (PeerInfo) with the recorded NODE_INFO peer",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    result: {
      peers: [
        {
          pubkey: NODE_INFO.reply.result.pubkey,
          address: "/ip4/127.0.0.1/tcp/8228/ws/p2p/QmXgH1FQRcmNPLDeUucqgxHy1BzULEo7Am4mgCwqzjZL4H",
        },
      ],
    },
  },
};

export const PARSE_INVOICE_SHA256 = {
  source: "constructed from README:710 and the recorded NEW_INVOICE_SHA256 invoice",
  reply: { jsonrpc: "2.0", id: 1, result: { invoice: NEW_INVOICE_SHA256.reply.result.invoice } },
};

export const SEND_PAYMENT_DRY_RUN = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05 (dry run, cap 150, 10% fee)",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    result: {
      payment_hash: "0xa57e023ee6f645a84f314e84ad19877b06cc0567891681be41d72e15961d74c9",
      payment_preimage: null,
      status: "Created",
      created_at: "0x1a24690f102",
      last_updated_at: "0x1a24690f102",
      failed_error: null,
      fee: "0x1312d00",
      custom_records: null,
    },
  },
};

export const SEND_PAYMENT_NO_PATH = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05 (fee above the default cap)",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    error: {
      code: -32000,
      message: "Send payment error: Failed to build route, PathFind error: no path found",
    },
  },
};

export const BUILD_ROUTER = {
  source: "recorded: testnet fnn 0.10.1, 2026-12-10",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    result: {
      router_hops: [
        {
          target: "03fe92f9e7b9c0114cf5f9d81263475417ec3826f1ecf44c1fbf52c813edcd5145",
          channel_outpoint:
            "0x91982815fa15904378ed90ead554f220fc7e12c866ba20ac30bc68abb2568c7500000000",
          amount_received: "0x5f5e100",
          incoming_tlc_expiry: "0x5265c00",
        },
      ],
    },
  },
};

export const BUILD_ROUTER_NO_PATH = {
  source: "recorded: testnet fnn 0.10.1, 2026-12-10 (unknown channel outpoint)",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    error: { code: -32000, message: "Network Graph error: PathFind error: no path found" },
  },
};

export const GET_PAYMENT_SUCCESS = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    result: {
      payment_hash: "0x135ce59fc841a8478afc459e7c28ce9b9a5d2d43e3bad85b51a84e9881de2a15",
      payment_preimage: "0xeb120fa9d0e90647b331284cb8fbf2787328fe391e1babe08e99cb67e124521b",
      status: "Success",
      created_at: "0x1a24694b8c7",
      last_updated_at: "0x1a24694b8d4",
      failed_error: null,
      fee: "0x0",
      custom_records: null,
    },
  },
};

export const GET_PAYMENT_FAILED = {
  source: "constructed from README:871 and the recorded GET_PAYMENT_SUCCESS",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    result: {
      ...GET_PAYMENT_SUCCESS.reply.result,
      payment_preimage: null,
      status: "Failed",
      failed_error: "PaymentFailed",
    },
  },
};

export type StubbedRequest = {
  readonly url: string;
  readonly headers: Headers;
  readonly body: {
    readonly jsonrpc: unknown;
    readonly id: number;
    readonly method: string;
    readonly params: readonly Readonly<Record<string, unknown>>[];
  };
};
export type FetchStub = { readonly fetch: typeof fetch; readonly requests: StubbedRequest[] };

// Assumes what fnn does: HTTP 200 with a JSON body that echoes the request's id.
export function stubFetch(...replies: readonly object[]): FetchStub {
  const requests: StubbedRequest[] = [];
  const queue = [...replies];
  const fetchStub = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const raw = typeof init?.body === "string" ? init.body : "";
    const body = JSON.parse(raw) as StubbedRequest["body"];
    requests.push({
      url: input instanceof Request ? input.url : input.toString(),
      headers: new Headers(init?.headers),
      body,
    });
    const reply = queue.shift();
    if (reply === undefined) return Promise.reject(new Error("stubFetch: no reply left"));
    return Promise.resolve(
      new Response(JSON.stringify({ ...reply, id: body.id }), { status: 200 }),
    );
  };
  return { fetch: fetchStub, requests };
}

export const FIXTURE_WALLET_LOCK = {
  code_hash: "0xd23761b364210735c19c60561d213fb3beae2fd6172743719eff6920e020baac",
  hash_type: "type",
  args: "0x0001f949a9cc83edefcd580eb3f0f3bae187c4d008db",
} as const;

export const FIXTURE_WALLET_CELL_DEPS = [
  {
    out_point: {
      tx_hash: "0x4dcf3f3b09efac8995d6cbee87c5345e812d310094651e0c3d9a730f32dc9263",
      index: "0x0",
    },
    dep_type: "dep_group",
  },
] as const;

const FIXTURE_UNSIGNED_FUNDING_TX: CkbJsonRpcTransaction = {
  version: "0x0",
  cell_deps: [
    ...FIXTURE_WALLET_CELL_DEPS,
    {
      out_point: {
        tx_hash: "0xf8de3bb47d055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d37",
        index: "0x0",
      },
      dep_type: "dep_group",
    },
  ],
  header_deps: [],
  inputs: [
    {
      previous_output: {
        tx_hash: "0x9a1c1bd0b4c0a7e2b1d7d5a5f1d5a3b4c2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7",
        index: "0x1",
      },
      since: "0x0",
    },
  ],
  outputs: [
    {
      capacity: "0x4a817c800",
      lock: {
        code_hash: "0x6c67887fe201ee0c7853f1682c0b77c0e6214044c156c7558269390a8afa6d7c",
        hash_type: "type",
        args: "0x00ab5c6ea9e2b8b2d1c3e4f5a6b7c8d9e0f1a2b3c4",
      },
      type: null,
    },
    {
      capacity: "0x1bf08eb000",
      lock: FIXTURE_WALLET_LOCK,
      type: null,
    },
  ],
  outputs_data: ["0x", "0x"],
  witnesses: ["0x", "0x"],
};

export const OPEN_CHANNEL_WITH_EXTERNAL_FUNDING_OK = {
  source: "constructed from README:390-439 and fiber-js types/channel.ts:87-121",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    result: {
      channel_id: "0x7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c",
      unsigned_funding_tx: FIXTURE_UNSIGNED_FUNDING_TX,
    },
  },
};

export const SUBMIT_SIGNED_FUNDING_TX_OK = {
  source: "constructed from README:443-466",
  reply: {
    jsonrpc: "2.0",
    id: 1,
    result: {
      channel_id: OPEN_CHANNEL_WITH_EXTERNAL_FUNDING_OK.reply.result.channel_id,
      funding_tx_hash: "0x3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e",
    },
  },
};

export const ABANDON_CHANNEL_OK = {
  source: "constructed from README:305-319 (returns None)",
  reply: { jsonrpc: "2.0", id: 1, result: null },
};
