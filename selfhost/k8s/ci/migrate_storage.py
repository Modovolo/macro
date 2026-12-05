"""Copy what LocalStack still holds (files, DynamoDB rows) to the permanent storage.

Run once after the first deploy with aws-gateway, before LocalStack restarts.
Never overwrites or deletes, so it is safe to re-run:
  kubectl -n macro exec -i deploy/localstack -c localstack -- \
    /opt/code/localstack/.venv/bin/python - < ci/migrate_storage.py
"""
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError


def client(service, host):
    return boto3.client(service, endpoint_url=f"http://{host}:4566", region_name="us-east-1",
                        aws_access_key_id="test", aws_secret_access_key="test",
                        config=Config(s3={"addressing_style": "path"}))


# setup_storage.py restarts aws-gateway; until it is ready, `localstack` refuses connections.
for _ in range(60):
    try:
        urllib.request.urlopen("http://localstack:4566/healthz", timeout=5)  # S3Proxy's, through the gateway
        break
    except OSError as e:
        print(f"waiting for aws-gateway: {e}")
        time.sleep(5)
else:
    sys.exit("aws-gateway is not answering at http://localstack:4566; check `kubectl -n macro get pods -l app=aws-gateway`")

old, new = client("s3", "localhost"), client("s3", "localstack")
old_db, new_db = client("dynamodb", "localhost"), client("dynamodb", "localstack")


def keys(s3, bucket):
    pages = s3.get_paginator("list_objects_v2").paginate(Bucket=bucket)
    return {o["Key"] for p in pages for o in p.get("Contents", [])}


# Deletes in bulk are the call S3 look-alikes most often refuse.
new.put_object(Bucket="static-file-storage", Key="_check", Body=b"ok")
assert new.get_object(Bucket="static-file-storage", Key="_check")["Body"].read() == b"ok"
errors = new.delete_objects(Bucket="static-file-storage", Delete={"Objects": [{"Key": "_check"}]}).get("Errors")
assert not errors and "_check" not in keys(new, "static-file-storage"), errors
print("storage check: write, read and delete work")

failed = 0
for bucket in (b["Name"] for b in old.list_buckets()["Buckets"]):
    def copy(key, bucket=bucket):
        try:
            o = old.get_object(Bucket=bucket, Key=key)
            extra = {k: o[k] for k in ("ContentType", "CacheControl", "ContentDisposition", "ContentEncoding", "Metadata") if o.get(k)}
            new.upload_fileobj(o["Body"], bucket, key, ExtraArgs=extra)
            return True
        except Exception as e:
            print(f"FAILED {bucket}/{key}: {e}")
            return False

    todo = keys(old, bucket) - keys(new, bucket)
    with ThreadPoolExecutor(8) as pool:
        done = sum(pool.map(copy, todo))
    failed += len(todo) - done
    print(f"{bucket}: copied {done} of {len(todo)}")

for table in new_db.list_tables()["TableNames"]:
    pk = next(k["AttributeName"] for k in new_db.describe_table(TableName=table)["Table"]["KeySchema"] if k["KeyType"] == "HASH")
    n = 0
    for page in old_db.get_paginator("scan").paginate(TableName=table):
        for item in page["Items"]:
            try:
                new_db.put_item(TableName=table, Item=item, ConditionExpression="attribute_not_exists(#k)",
                                ExpressionAttributeNames={"#k": pk})
                n += 1
            except ClientError as e:
                if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                    raise
    print(f"{table}: copied {n} rows")
sys.exit(f"{failed} files failed; run this again" if failed else 0)
