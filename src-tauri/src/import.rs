use crate::crypto::totp::{Algorithm, OtpEngine};
use crate::storage::vault::NewAccountInput;
use serde_json::Value;

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(byte) = u8::from_str_radix(hex, 16) {
                    out.push(byte);
                    i += 3;
                    continue;
                }
            }
        }
        if bytes[i] == b'+' {
            out.push(b' ');
        } else {
            out.push(bytes[i]);
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

pub fn clean_secret(secret: &str) -> Option<String> {
    let cleaned: String = secret
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .collect::<String>()
        .to_uppercase()
        .trim_end_matches('=')
        .to_string();
    if cleaned.is_empty() {
        return None;
    }
    OtpEngine::decode_secret(&cleaned).ok()?;
    Some(cleaned)
}

fn parse_algorithm(raw: &str) -> Algorithm {
    let norm = raw.trim().to_uppercase().replace('-', "").replace('_', "");
    match norm.as_str() {
        "SHA256" | "HMACSHA256" => Algorithm::SHA256,
        "SHA512" | "HMACSHA512" => Algorithm::SHA512,
        _ => Algorithm::SHA1,
    }
}

pub fn parse_otpauth_uri(uri: &str) -> Option<NewAccountInput> {
    let parsed = url::Url::parse(uri.trim()).ok()?;
    if parsed.scheme() != "otpauth" {
        return None;
    }
    let otp_type = parsed.host_str().unwrap_or("totp").to_lowercase();
    if otp_type != "totp" && otp_type != "hotp" {
        return None;
    }
    let params: std::collections::HashMap<String, String> = parsed
        .query_pairs()
        .map(|(k, v)| (k.to_lowercase(), v.to_string()))
        .collect();
    let secret = clean_secret(params.get("secret")?)?;

    let path = percent_decode(parsed.path().trim_start_matches('/'));
    let mut issuer = params.get("issuer").cloned().unwrap_or_default();
    let mut label = path.clone();
    if let Some(colon) = path.find(':') {
        let left = path[..colon].trim();
        let right = path[colon + 1..].trim();
        if issuer.is_empty() {
            issuer = left.to_string();
        }
        label = right.to_string();
    }
    if label.trim().is_empty() {
        label = issuer.clone();
    }
    if issuer.trim().is_empty() {
        issuer = label.clone();
    }

    let raw_digits = params
        .get("digits")
        .and_then(|d| d.parse::<u32>().ok())
        .unwrap_or(6);
    let period = params
        .get("period")
        .and_then(|p| p.parse::<u64>().ok())
        .filter(|p| *p >= 1 && *p <= 3600)
        .unwrap_or(30);
    let is_hotp = otp_type == "hotp";
    let issuer_lower = issuer.to_lowercase();
    let label_lower = label.to_lowercase();
    let is_steam = params
        .get("type")
        .map(|t| t.eq_ignore_ascii_case("steam"))
        .unwrap_or(false)
        || ((issuer_lower.contains("steam") || label_lower.contains("steam")) && raw_digits == 5);
    let digits = if is_steam {
        5
    } else if (5..=8).contains(&raw_digits) {
        raw_digits
    } else {
        6
    };
    let counter = params
        .get("counter")
        .and_then(|c| c.parse::<u64>().ok())
        .unwrap_or(0);

    Some(NewAccountInput {
        issuer,
        label,
        secret,
        algorithm: parse_algorithm(
            params
                .get("algorithm")
                .map(String::as_str)
                .unwrap_or("SHA1"),
        ),
        digits,
        period,
        is_hotp,
        is_steam,
        group_id: None,
        counter: if is_hotp { counter } else { 0 },
    })
}

fn value_str<'a>(value: &'a Value, keys: &[&str]) -> Option<&'a str> {
    for key in keys {
        if let Some(found) = value.get(*key).and_then(Value::as_str) {
            if !found.trim().is_empty() {
                return Some(found);
            }
        }
    }
    None
}

fn value_u64(value: &Value, keys: &[&str]) -> Option<u64> {
    for key in keys {
        if let Some(v) = value.get(*key) {
            if let Some(n) = v.as_u64() {
                return Some(n);
            }
            if let Some(s) = v.as_str() {
                if let Ok(n) = s.trim().parse::<u64>() {
                    return Some(n);
                }
            }
        }
    }
    None
}

fn nested<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    value.get(key).filter(|v| v.is_object())
}

fn extract_account(obj: &Value) -> Option<NewAccountInput> {
    // Explicit otpauth URI fields.
    if let Some(uri) = value_str(obj, &["uri", "otpauth", "otpauth_uri"]) {
        if uri.trim().starts_with("otpauth://") {
            return parse_otpauth_uri(uri);
        }
    }
    // Bitwarden login.totp
    if let Some(login) = nested(obj, "login") {
        if let Some(totp) = login.get("totp").and_then(Value::as_str) {
            if totp.trim().starts_with("otpauth://") {
                return parse_otpauth_uri(totp);
            }
            let secret = clean_secret(totp)?;
            let issuer = value_str(obj, &["name", "issuer"])
                .unwrap_or("Bitwarden")
                .to_string();
            let label = value_str(login, &["username"])
                .or_else(|| value_str(obj, &["label", "account"]))
                .unwrap_or("Account")
                .to_string();
            return Some(NewAccountInput {
                issuer,
                label,
                secret,
                algorithm: Algorithm::SHA1,
                digits: 6,
                period: 30,
                is_hotp: false,
                is_steam: false,
                group_id: None,
                counter: 0,
            });
        }
    }

    let info = nested(obj, "info");
    let otp = nested(obj, "otp");
    let secret_raw = value_str(obj, &["secret", "key"])
        .or_else(|| info.and_then(|v| value_str(v, &["secret"])))
        .or_else(|| otp.and_then(|v| value_str(v, &["secret"])))?;
    let secret = clean_secret(secret_raw)?;

    // Only treat an object as an account when it also carries a name/account field.
    let issuer = value_str(obj, &["issuer", "service", "name"])
        .or_else(|| otp.and_then(|v| value_str(v, &["issuer", "service"])))
        .or_else(|| info.and_then(|v| value_str(v, &["issuer"])));
    let label_candidate = value_str(
        obj,
        &["label", "account", "username", "email", "login", "name"],
    )
    .or_else(|| otp.and_then(|v| value_str(v, &["label", "account", "username"])));
    if issuer.is_none() && label_candidate.is_none() {
        return None;
    }
    let issuer = issuer.unwrap_or("Service").to_string();
    let mut label = label_candidate.unwrap_or("Account").to_string();
    if let Some(otp_account) = otp.and_then(|v| value_str(v, &["account", "label"])) {
        label = otp_account.to_string();
    }

    let algorithm_raw = value_str(obj, &["algorithm", "algo"])
        .or_else(|| otp.and_then(|v| value_str(v, &["algorithm", "algo"])))
        .or_else(|| info.and_then(|v| value_str(v, &["algo", "algorithm"])))
        .unwrap_or("SHA1");

    let type_raw = value_str(obj, &["type", "kind", "otp_type"])
        .or_else(|| otp.and_then(|v| value_str(v, &["tokenType", "type"])))
        .unwrap_or("totp")
        .to_lowercase();
    let is_hotp = type_raw.contains("hotp");

    let raw_digits = value_u64(obj, &["digits"])
        .or_else(|| otp.and_then(|v| value_u64(v, &["digits"])))
        .or_else(|| info.and_then(|v| value_u64(v, &["digits"])))
        .unwrap_or(6) as u32;
    let raw_period = value_u64(obj, &["period", "timer"])
        .or_else(|| otp.and_then(|v| value_u64(v, &["period", "timer"])))
        .or_else(|| info.and_then(|v| value_u64(v, &["period"])))
        .unwrap_or(30);
    let period = if (1..=3600).contains(&raw_period) {
        raw_period
    } else {
        30
    };
    let counter = value_u64(obj, &["counter"])
        .or_else(|| otp.and_then(|v| value_u64(v, &["counter"])))
        .or_else(|| info.and_then(|v| value_u64(v, &["counter"])))
        .unwrap_or(0);

    let looks_steam = issuer.to_lowercase().contains("steam")
        || label.to_lowercase().contains("steam")
        || type_raw.contains("steam");
    let is_steam = looks_steam && (raw_digits == 5 || type_raw.contains("steam"));
    let digits = if is_steam {
        5
    } else if (5..=8).contains(&raw_digits) {
        raw_digits
    } else {
        6
    };

    Some(NewAccountInput {
        issuer,
        label,
        secret,
        algorithm: parse_algorithm(algorithm_raw),
        digits,
        period,
        is_hotp,
        is_steam,
        group_id: value_str(obj, &["group", "folder"]).map(str::to_string),
        counter: if is_hotp { counter } else { 0 },
    })
}

fn collect_json_accounts(value: &Value, out: &mut Vec<NewAccountInput>) {
    match value {
        Value::Array(items) => {
            for item in items {
                collect_json_accounts(item, out);
            }
        }
        Value::Object(map) => {
            if let Some(account) = extract_account(value) {
                out.push(account);
                // A matched account object may still contain nested unrelated objects; skip known containers.
                if !map.contains_key("items")
                    && !map.contains_key("services")
                    && !map.contains_key("db")
                {
                    return;
                }
            }
            for child in map.values() {
                collect_json_accounts(child, out);
            }
        }
        Value::String(text) => {
            if text.trim().starts_with("otpauth://") {
                if let Some(account) = parse_otpauth_uri(text) {
                    out.push(account);
                }
            }
        }
        _ => {}
    }
}

fn parse_csv_rows(content: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut chars = content.chars().peekable();
    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(ch);
            }
        } else {
            match ch {
                '"' => in_quotes = true,
                ',' => {
                    row.push(std::mem::take(&mut field));
                }
                '\r' => {}
                '\n' => {
                    row.push(std::mem::take(&mut field));
                    if row.iter().any(|f| !f.trim().is_empty()) {
                        rows.push(std::mem::take(&mut row));
                    } else {
                        row.clear();
                    }
                }
                other => field.push(other),
            }
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        if row.iter().any(|f| !f.trim().is_empty()) {
            rows.push(row);
        }
    }
    rows
}

fn parse_csv(content: &str) -> Result<Vec<NewAccountInput>, String> {
    let rows = parse_csv_rows(content);
    let Some(header) = rows.first() else {
        return Err("CSV file is empty.".to_string());
    };
    let headers: Vec<String> = header.iter().map(|h| h.trim().to_lowercase()).collect();
    let find = |names: &[&str]| -> Option<usize> {
        headers
            .iter()
            .position(|h| names.iter().any(|n| h == n || h.contains(n)))
    };
    let issuer_idx = find(&["issuer", "service", "name"]);
    let label_idx = find(&["label", "account", "username", "email"]);
    let secret_idx = find(&["secret", "key"]);
    let Some(secret_idx) = secret_idx else {
        return Err("CSV is missing a secret column.".to_string());
    };
    let algo_idx = find(&["algorithm", "algo"]);
    let digits_idx = find(&["digits"]);
    let period_idx = find(&["period", "timer"]);
    let type_idx = find(&["type", "kind"]);
    let counter_idx = find(&["counter"]);
    let group_idx = find(&["group", "folder"]);

    let mut out = Vec::new();
    for row in rows.iter().skip(1) {
        let get = |idx: Option<usize>| -> String {
            idx.and_then(|i| row.get(i))
                .map(|s| s.trim().to_string())
                .unwrap_or_default()
        };
        let Some(secret) = clean_secret(&get(Some(secret_idx))) else {
            continue;
        };
        let issuer = {
            let v = get(issuer_idx);
            if v.is_empty() {
                "Service".to_string()
            } else {
                v
            }
        };
        let label = {
            let v = get(label_idx);
            if v.is_empty() {
                "Account".to_string()
            } else {
                v
            }
        };
        let type_raw = get(type_idx).to_lowercase();
        let is_hotp = type_raw.contains("hotp");
        let raw_digits: u32 = get(digits_idx).parse().unwrap_or(6);
        let raw_period: u64 = get(period_idx).parse().unwrap_or(30);
        let period = if (1..=3600).contains(&raw_period) {
            raw_period
        } else {
            30
        };
        let looks_steam = issuer.to_lowercase().contains("steam")
            || label.to_lowercase().contains("steam")
            || type_raw.contains("steam");
        let is_steam = looks_steam && (raw_digits == 5 || type_raw.contains("steam"));
        let digits = if is_steam {
            5
        } else if (5..=8).contains(&raw_digits) {
            raw_digits
        } else {
            6
        };
        let group = get(group_idx);
        out.push(NewAccountInput {
            issuer,
            label,
            secret,
            algorithm: parse_algorithm(&get(algo_idx)),
            digits,
            period,
            is_hotp,
            is_steam,
            group_id: if group.is_empty() { None } else { Some(group) },
            counter: if is_hotp {
                get(counter_idx).parse().unwrap_or(0)
            } else {
                0
            },
        });
    }
    if out.is_empty() {
        return Err("No valid accounts found in CSV file.".to_string());
    }
    Ok(out)
}

pub fn parse_import_file(file_name: &str, content: &str) -> Result<Vec<NewAccountInput>, String> {
    let trimmed = content.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Err("Import file is empty.".to_string());
    }
    let lower_name = file_name.to_lowercase();
    let looks_json = trimmed.starts_with('{') || trimmed.starts_with('[');
    if lower_name.ends_with(".csv")
        || (!looks_json && trimmed.lines().next().unwrap_or("").contains(','))
    {
        return parse_csv(trimmed);
    }
    let value: Value =
        serde_json::from_str(trimmed).map_err(|e| format!("Invalid JSON import file: {}", e))?;
    let mut accounts = Vec::new();
    collect_json_accounts(&value, &mut accounts);
    if accounts.is_empty() {
        return Err("No supported accounts found in the JSON file.".to_string());
    }
    Ok(accounts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_otpauth_uri() {
        let uri = "otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA256&digits=8&period=60";
        let acc = parse_otpauth_uri(uri).expect("should parse");
        assert_eq!(acc.issuer, "GitHub");
        assert_eq!(acc.label, "alice");
        assert_eq!(acc.digits, 8);
        assert_eq!(acc.period, 60);
        assert!(matches!(acc.algorithm, Algorithm::SHA256));
    }

    #[test]
    fn parses_bitwarden_json() {
        let data = r#"{"items":[{"name":"GitHub","login":{"username":"alice","totp":"otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP&issuer=GitHub"}}]}"#;
        let accounts = parse_import_file("bitwarden.json", data).unwrap();
        assert_eq!(accounts.len(), 1);
        assert_eq!(accounts[0].issuer, "GitHub");
    }

    #[test]
    fn parses_aegis_json() {
        let data = r#"{"db":{"entries":[{"type":"totp","name":"Reddit","issuer":"Reddit","info":{"secret":"JBSWY3DPEHPK3PXP","algo":"SHA1","digits":6,"period":30}}]}}"#;
        let accounts = parse_import_file("aegis.json", data).unwrap();
        assert_eq!(accounts.len(), 1);
        assert_eq!(accounts[0].issuer, "Reddit");
        assert_eq!(accounts[0].label, "Reddit");
    }

    #[test]
    fn parses_csv_import() {
        let data = "issuer,account,secret,algorithm,digits,period\nGoogle,user@gmail.com,JBSWY3DPEHPK3PXP,SHA1,6,30\n";
        let accounts = parse_import_file("export.csv", data).unwrap();
        assert_eq!(accounts.len(), 1);
        assert_eq!(accounts[0].label, "user@gmail.com");
    }

    #[test]
    fn rejects_malformed_otpauth() {
        assert!(parse_otpauth_uri("otpauth://totp/x?secret=notbase32!!").is_none());
        assert!(parse_otpauth_uri("https://example.com").is_none());
    }
}
