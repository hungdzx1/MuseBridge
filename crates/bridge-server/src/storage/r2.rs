use chrono::Utc;
use hmac::{Hmac, Mac};
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use sha2::{Digest, Sha256};

type HmacSha256 = Hmac<Sha256>;

/// AWS SigV4 unreserved characters: A-Z a-z 0-9 - _ . ~
const AWS_ENCODE_SET: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'~');

const AWS_PATH_ENCODE_SET: &AsciiSet = &AWS_ENCODE_SET.remove(b'/');

pub struct R2Storage {
    account_id: String,
    access_key_id: String,
    secret_access_key: String,
    bucket: String,
}

impl R2Storage {
    pub fn new(
        account_id: String,
        access_key_id: String,
        secret_access_key: String,
        bucket: String,
    ) -> Self {
        Self {
            account_id,
            access_key_id,
            secret_access_key,
            bucket,
        }
    }

    pub fn presign_put(&self, key: &str, _content_type: &str, expires_secs: u64) -> String {
        self.presign("PUT", key, expires_secs)
    }

    pub fn presign_get(&self, key: &str, expires_secs: u64) -> String {
        self.presign("GET", key, expires_secs)
    }

    /// Standard AWS Signature Version 4 query-string presigner for Cloudflare R2 (region = "auto").
    fn presign(&self, method: &str, key: &str, expires_secs: u64) -> String {
        let now = Utc::now();
        let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
        let date_stamp = now.format("%Y%m%d").to_string();
        let region = "auto";
        let service = "s3";

        let host = format!("{}.r2.cloudflarestorage.com", self.account_id);
        let clean_key = key.trim_start_matches('/');
        let encoded_bucket = utf8_percent_encode(&self.bucket, AWS_ENCODE_SET).to_string();
        let encoded_key = utf8_percent_encode(clean_key, AWS_PATH_ENCODE_SET).to_string();
        let canonical_uri = format!("/{encoded_bucket}/{encoded_key}");

        let credential_scope = format!("{date_stamp}/{region}/{service}/aws4_request");
        let credential = format!("{}/{}", self.access_key_id, credential_scope);

        // Query parameters must be sorted alphabetically by parameter name
        let mut params = vec![
            ("X-Amz-Algorithm", "AWS4-HMAC-SHA256".to_string()),
            ("X-Amz-Credential", credential),
            ("X-Amz-Date", amz_date.clone()),
            ("X-Amz-Expires", expires_secs.to_string()),
            ("X-Amz-SignedHeaders", "host".to_string()),
        ];
        params.sort_by(|a, b| a.0.cmp(b.0));

        let canonical_querystring = params
            .iter()
            .map(|(k, v)| {
                format!(
                    "{}={}",
                    utf8_percent_encode(k, AWS_ENCODE_SET),
                    utf8_percent_encode(v, AWS_ENCODE_SET)
                )
            })
            .collect::<Vec<_>>()
            .join("&");

        let canonical_headers = format!("host:{host}\n");
        let signed_headers = "host";
        let payload_hash = "UNSIGNED-PAYLOAD";

        let canonical_request = format!(
            "{method}\n{canonical_uri}\n{canonical_querystring}\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
        );

        let canonical_request_hash = hex::encode(Sha256::digest(canonical_request.as_bytes()));
        let string_to_sign = format!(
            "AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{canonical_request_hash}"
        );

        let k_date = hmac_sha256(
            format!("AWS4{}", self.secret_access_key).as_bytes(),
            date_stamp.as_bytes(),
        );
        let k_region = hmac_sha256(&k_date, region.as_bytes());
        let k_service = hmac_sha256(&k_region, service.as_bytes());
        let k_signing = hmac_sha256(&k_service, b"aws4_request");
        let signature = hex::encode(hmac_sha256(&k_signing, string_to_sign.as_bytes()));

        format!("https://{host}{canonical_uri}?{canonical_querystring}&X-Amz-Signature={signature}")
    }
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC can take key of any size");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}
