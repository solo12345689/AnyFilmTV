// Shared JP channel catalog and stream URL builder
export const JP_CHANNELS = [
  {
    id: "jp-bs15",
    cid: "bs15",
    name: "BS Animax",
    logo: "/api/proxy?url=https%3A%2F%2Fwww.lyngsat-logo.com%2Flogo%2Ftv%2Faa%2Fanimax_asia.png",
    group: "JP",
  },
  {
    id: "jp-cs07",
    cid: "cs07",
    name: "Kids Station TV",
    logo: "/api/proxy?url=https%3A%2F%2Fwww.lyngsat-logo.com%2Flogo%2Ftv%2Fkk%2Fkidsstation.png",
    group: "JP",
  },
  {
    id: "jp-cs25",
    cid: "cs25",
    name: "Cartoon Network",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcT_DrBKTKhBOrH6HqVoJK6-S0nAS_FYnXmjxIGBoy52qg&s=10",
    group: "JP",
  },
  {
    id: "jp-bs24",
    cid: "bs24",
    name: "Disney Channel",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTwc4PT78ORIkf6zi0I32RBuWwRChaV_GheDAmc6ms-6w&s=10",
    group: "JP",
  },
  {
    id: "jp-bs02",
    cid: "bs02",
    name: "BS NTV",
    logo: "https://i.imgur.com/IxD8V5X.png",
    group: "JP",
  },
  {
    id: "jp-bs06",
    cid: "bs06",
    name: "BS Fuji",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRYg9Wwv9d0IpP12gGywEJbbV4hovkyRQgT7wp-J2XfSg&s=10",
    group: "JP",
  },
  {
    id: "jp-bs03",
    cid: "bs03",
    name: "BS Asahi",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQ3eHhkUKNmW3SVhAeU4rTxavd_uMgiaodTbEPNDCdDBA&s=10",
    group: "JP",
  },
  {
    id: "jp-bs05",
    cid: "bs05",
    name: "BS TV Tokyo",
    logo: "https://upload.wikimedia.org/wikipedia/commons/thumb/c/c1/TV_Tokyo_%28Japanese%29_2023.svg/960px-TV_Tokyo_%28Japanese%29_2023.svg.png",
    group: "JP",
  },
  {
    id: "jp-gx05",
    cid: "gx05",
    name: "TV Osaka",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSaccQOMkTprsTW9-IiHGPNvJog9crWIpCL3qwm7b0lKg&s=10",
    group: "JP",
  },
];

export function resolveJpStream(id) {
  const ch = JP_CHANNELS.find(c => c.id === id);
  if (!ch) return null;
  const url = `http://103-255-250-188.sslip.io:5002/${ch.cid}.m3u8?channel=zhongying&gid=${ch.cid}&token=guoziyun`;
  return {
    id: ch.id,
    name: ch.name,
    logo: ch.logo,
    category: ch.group,
    urls: [url],
    cookie: "",
    clearKeys: {},
    backups: [],
  };
}
