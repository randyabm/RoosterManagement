-- With the SMS gateway the code is generated and checked by the gateway, so no hash is stored here.
ALTER TABLE phone_codes ALTER COLUMN code_hash DROP NOT NULL;
