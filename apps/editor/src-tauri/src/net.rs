//! Network interfaces the preview server can bind (spec 08 § 8.4).

use std::net::{IpAddr, Ipv4Addr};

use serde::Serialize;

/// An IPv4 address of this machine.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetInterface {
    /// Adapter name, e.g. `Wi-Fi`, `eth0`.
    pub name: String,
    pub address: String,
    /// In a private range (10/8, 172.16/12, 192.168/16): a LAN address.
    pub private: bool,
    pub loopback: bool,
}

/// Sort key: private LAN addresses first, then other addresses, loopback last.
fn rank(i: &NetInterface) -> u8 {
    if i.loopback {
        2
    } else if i.private {
        0
    } else {
        1
    }
}

/// Orders interfaces for the editor (default = first) and drops duplicate addresses.
pub fn arrange(mut list: Vec<NetInterface>) -> Vec<NetInterface> {
    list.sort_by(|a, b| rank(a).cmp(&rank(b)).then_with(|| a.name.cmp(&b.name)));
    let mut seen = std::collections::HashSet::new();
    list.retain(|i| seen.insert(i.address.clone()));
    list
}

fn describe(name: String, ip: Ipv4Addr) -> NetInterface {
    NetInterface {
        name,
        address: ip.to_string(),
        private: ip.is_private(),
        loopback: ip.is_loopback(),
    }
}

/// The machine's IPv4 interfaces that are up, LAN addresses first, loopback last. Loopback is
/// always listed (for testing on this machine).
pub fn interfaces() -> Vec<NetInterface> {
    let mut list: Vec<NetInterface> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|i| i.is_oper_up() || i.is_loopback())
        .filter_map(|i| match i.ip() {
            IpAddr::V4(ip) if !ip.is_link_local() && !ip.is_unspecified() => {
                Some(describe(i.name, ip))
            }
            _ => None,
        })
        .collect();
    if !list.iter().any(|i| i.loopback) {
        list.push(describe("Loopback".into(), Ipv4Addr::LOCALHOST));
    }
    arrange(list)
}

/// True if the server may bind `ip`: `0.0.0.0` (the user picked "All interfaces"), loopback, or
/// an address of this machine.
pub fn bindable(ip: IpAddr, known: &[NetInterface]) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_unspecified()
                || v4.is_loopback()
                || known.iter().any(|i| i.address == v4.to_string())
        }
        IpAddr::V6(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lan_addresses_come_first_loopback_last() {
        let list = arrange(vec![
            describe("lo".into(), Ipv4Addr::LOCALHOST),
            describe("vpn".into(), Ipv4Addr::new(100, 64, 0, 2)),
            describe("Wi-Fi".into(), Ipv4Addr::new(192, 168, 1, 23)),
            describe("Ethernet".into(), Ipv4Addr::new(10, 0, 0, 5)),
            describe("dup".into(), Ipv4Addr::new(10, 0, 0, 5)),
        ]);
        let names: Vec<_> = list.iter().map(|i| i.name.as_str()).collect();
        assert_eq!(names, ["Ethernet", "Wi-Fi", "vpn", "lo"]);
        assert!(list[0].private && !list[2].private && list[3].loopback);
    }

    #[test]
    fn lists_this_machine_with_loopback() {
        let list = interfaces();
        assert!(list.iter().any(|i| i.loopback && i.address == "127.0.0.1"));
        assert!(list.last().is_some_and(|i| i.loopback));
    }

    #[test]
    fn only_binds_known_addresses() {
        let known = vec![describe("Wi-Fi".into(), Ipv4Addr::new(192, 168, 1, 23))];
        assert!(bindable("192.168.1.23".parse().unwrap(), &known));
        assert!(bindable("127.0.0.1".parse().unwrap(), &known));
        assert!(bindable("0.0.0.0".parse().unwrap(), &known));
        assert!(!bindable("192.168.1.99".parse().unwrap(), &known));
        assert!(!bindable("::1".parse().unwrap(), &known));
    }
}
