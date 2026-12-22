const SERVICE_NAMES: Record<number, string> = {
  7: 'echo', 9: 'discard', 13: 'daytime', 21: 'ftp', 22: 'ssh', 23: 'telnet',
  25: 'smtp', 37: 'time', 49: 'tacacs', 53: 'dns', 69: 'tftp', 79: 'finger',
  80: 'http', 88: 'kerberos', 110: 'pop3', 111: 'rpcbind', 113: 'ident',
  119: 'nntp', 123: 'ntp', 135: 'msrpc', 137: 'netbios-ns', 138: 'netbios-dgm',
  139: 'netbios-ssn', 143: 'imap', 161: 'snmp', 162: 'snmptrap', 179: 'bgp',
  389: 'ldap', 443: 'https', 445: 'smb', 465: 'smtps', 512: 'exec', 513: 'login',
  514: 'shell', 515: 'printer', 548: 'afp', 554: 'rtsp', 587: 'submission',
  631: 'ipp', 636: 'ldaps', 646: 'ldp', 853: 'dns-over-tls', 873: 'rsync',
  993: 'imaps', 995: 'pop3s', 1025: 'rpc', 1080: 'socks', 1099: 'rmireg',
  1433: 'mssql', 1434: 'mssql', 1521: 'oracle', 1723: 'pptp', 2049: 'nfs',
  2121: 'ftp-proxy', 2222: 'ssh-alt', 2375: 'docker', 3128: 'squid', 3260: 'iscsi',
  3306: 'mysql', 3389: 'rdp', 3690: 'svn', 4369: 'epmd', 4444: 'krb524',
  5000: 'upnp', 5353: 'mdns', 5432: 'postgres', 5555: 'adb', 5672: 'amqp',
  5800: 'vnc', 5900: 'vnc', 5985: 'winrm', 5986: 'winrm-ssl', 6379: 'redis',
  6667: 'irc', 7001: 'weblogic', 7002: 'weblogic', 8000: 'http-alt', 8009: 'ajp',
  8080: 'http-proxy', 8180: 'http-alt', 8443: 'https-alt', 8888: 'http-alt',
  9000: 'cslistener', 9090: 'websm', 9200: 'elastic', 9443: 'https-alt',
  9999: 'abyss', 11211: 'memcache', 27017: 'mongodb', 50070: 'hdfs',
  61616: 'activemq', 22000: 'syncthing',
};

export function serviceName(port: number, fallback = '', proto = 'tcp'): string {
  const known = SERVICE_NAMES[port];
  if (known) return known;
  const value = String(fallback || '').trim();
  const lower = value.toLowerCase();
  if (!value || lower === proto || lower === 'tcp' || lower === 'udp') return '';
  return value;
}
