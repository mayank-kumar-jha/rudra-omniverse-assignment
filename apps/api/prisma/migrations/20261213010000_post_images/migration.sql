CREATE TABLE "PostImage" (
    "postId" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    CONSTRAINT "PostImage_pkey" PRIMARY KEY ("postId"),
    CONSTRAINT "PostImage_valid_dimensions" CHECK ("width" > 0 AND "height" > 0),
    CONSTRAINT "PostImage_valid_size" CHECK ("sizeBytes" = octet_length("bytes") AND "sizeBytes" > 0),
    CONSTRAINT "PostImage_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
