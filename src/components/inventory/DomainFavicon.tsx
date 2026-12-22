import { useEffect, useState } from 'react';

const LOAD_TIMEOUT = 2500;

export function DomainFavicon({
  domain,
  fallbackDomain,
  protocol,
  className,
}: {
  domain: string;
  fallbackDomain?: string;
  protocol?: string;
  className?: string;
}) {
  const hosts = Array.from(
    new Set([domain, fallbackDomain].filter((host): host is string => Boolean(host))),
  );
  const schemes = protocol === 'http' ? ['http', 'https'] : ['https', 'http'];
  const candidates = hosts.flatMap((host) =>
    schemes.map((scheme) => `${scheme}://${host}/favicon.ico`),
  );
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (loaded || index >= candidates.length) return;
    setLoaded(false);
    const timer = window.setTimeout(
      () => setIndex((value) => value + 1),
      LOAD_TIMEOUT,
    );
    return () => window.clearTimeout(timer);
  }, [candidates.length, index, loaded]);

  if (index >= candidates.length) return null;

  return (
    <img
      className={className}
      src={candidates[index]}
      alt=""
      referrerPolicy="no-referrer"
      loading="lazy"
      style={{ display: loaded ? 'block' : 'none' }}
      onLoad={() => setLoaded(true)}
      onError={() => setIndex((value) => value + 1)}
    />
  );
}
